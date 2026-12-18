// Reservas del cliente: crear (núcleo distribuido), listar, ver y cancelar.
import { DateTime } from 'luxon';
import { pool, enTransaccion } from '../db/pool.js';
import { ahora as ahoraLima, momentoDeHora, ZONA } from '../config/tiempo.js';
import { ESTADOS_ACTIVOS } from './estados.js';
import { obtenerConfiguracion } from './configuracion.js';
import { fechaDentroDeVentana, MINUTOS_ANTICIPACION } from './disponibilidad.js';
import { calcularPrecio } from './precios.js';
import { transicionPermitida } from './transiciones.js';
import { registrarEnBitacora } from './bitacora.js';
import { avisarCambioHorario } from './eventos.js';
import { ErrorReserva, ErrorPrecioCambiado } from './errores.js';

export const MAX_RESERVAS_ACTIVAS = 2;
export const MENSAJE_CRUCE = 'Este horario acaba de ser reservado por otra persona';

const COLUMNAS = `r.id, r.cancha_id, c.nombre AS cancha, c.tipo, lower(r.rango) AS inicio, upper(r.rango) AS fin,
                  r.horas, r.precio_total, r.monto_adelanto, r.estado, r.numero_operacion, r.metodo_pago,
                  r.devolucion, r.expira_en, r.motivo, r.cliente_id, r.creado_en`;

/**
 * Pasa a EXPIRADA las reservas PENDIENTE_PAGO cuyo plazo venció y devuelve las afectadas.
 * La usa cada intento de reserva (dentro de su transacción) y el proceso de cada 60 s (Fase 6).
 */
export async function expirarVencidas(db) {
  const { rows } = await db.query(
    `UPDATE reservas SET estado = 'EXPIRADA', actualizado_en = now()
     WHERE estado = 'PENDIENTE_PAGO' AND expira_en < now()
     RETURNING id, cancha_id, cliente_id, lower(rango) AS inicio, upper(rango) AS fin`,
  );
  return rows;
}

/**
 * Datos de la reserva que se está armando: valida fecha, horas y horario, y calcula el precio.
 * La usan el resumen (GET) y la confirmación (POST), así ambos aplican exactamente las mismas reglas.
 */
export async function prepararReserva({ canchaId, fecha, inicio, horas }, db = pool) {
  const ahora = ahoraLima();
  const config = await obtenerConfiguracion(db);
  const cancha = (await db.query('SELECT id, nombre, tipo, precio_dia, precio_noche, activa FROM canchas WHERE id = $1', [canchaId])).rows[0];
  if (!cancha || !cancha.activa) {
    throw new ErrorReserva('Esa cancha no existe o no está disponible.', 404);
  }

  const dia = fechaDentroDeVentana(fecha, config.dias_ventana, ahora);
  if (!dia) {
    throw new ErrorReserva(`Solo puedes reservar desde hoy hasta dentro de ${config.dias_ventana} días.`);
  }
  if (!Number.isInteger(horas) || horas < 1 || horas > 3) {
    throw new ErrorReserva('Puedes reservar de 1 a 3 horas seguidas.');
  }

  const horario = (await db.query('SELECT abierto, apertura, cierre FROM horarios_atencion WHERE dia_semana = $1', [dia.weekday])).rows[0];
  if (!horario.abierto) {
    throw new ErrorReserva('El complejo no atiende ese día.');
  }
  if (inicio < horario.apertura || inicio + horas > horario.cierre) {
    // Incluye una reserva que cruzaría la hora de cierre.
    throw new ErrorReserva(`Ese día atendemos de ${horario.apertura}:00 a ${horario.cierre}:00. Elige horas dentro de ese horario.`);
  }

  const desde = momentoDeHora(dia.toISODate(), inicio);
  const hasta = desde.plus({ hours: horas });
  if (desde < ahora.plus({ minutes: MINUTOS_ANTICIPACION })) {
    throw new ErrorReserva(`Para hoy solo se puede reservar con al menos ${MINUTOS_ANTICIPACION} minutos de anticipación.`);
  }

  return { config, cancha, dia, desde, hasta, horas, inicio, precio: calcularPrecio(cancha, inicio, horas, config) };
}

/** ¿Hay un bloqueo o una reserva activa en el rango? Revisa también las horas intermedias. */
async function verificarRangoLibre(db, canchaId, desde, hasta) {
  const bloqueado = await db.query(
    `SELECT 1 FROM bloqueos WHERE (cancha_id IS NULL OR cancha_id = $1)
       AND rango && tstzrange($2::timestamptz, $3::timestamptz, '[)') LIMIT 1`,
    [canchaId, desde.toISO(), hasta.toISO()],
  );
  if (bloqueado.rows.length) {
    throw new ErrorReserva('Una de esas horas está bloqueada por el complejo. Elige otro horario.', 409);
  }
  const ocupado = await db.query(
    `SELECT 1 FROM reservas WHERE cancha_id = $1 AND estado = ANY($2)
       AND rango && tstzrange($3::timestamptz, $4::timestamptz, '[)') LIMIT 1`,
    [canchaId, ESTADOS_ACTIVOS, desde.toISO(), hasta.toISO()],
  );
  if (ocupado.rows.length) {
    throw new ErrorReserva(MENSAJE_CRUCE, 409);
  }
}

async function buscarPorClave(db, clave) {
  const { rows } = await db.query('SELECT id, cliente_id FROM reservas WHERE clave_idempotencia = $1', [clave]);
  return rows[0] ?? null;
}

/**
 * Crea la reserva de un cliente. Todo ocurre en UNA transacción:
 *  1. expira las pendientes vencidas;
 *  2. candado (FOR UPDATE) sobre la cancha y sobre el cliente;
 *  3. valida reglas, límites y precio;
 *  4. inserta. Si aun así dos reservas chocan, la restricción EXCLUDE de la base lo impide (23P01).
 *
 * `clave` es la clave de idempotencia del formulario: si el mismo formulario llega dos veces
 * (doble clic, dos pestañas, botón atrás), se devuelve la reserva ya creada en vez de otra.
 *
 * @returns {{ id: number, repetida: boolean }}
 */
export async function crearReserva({ usuarioId, canchaId, fecha, inicio, horas, clave, totalVisto }) {
  const resultado = await enTransaccion(async (cliente) => {
    const previa = await buscarPorClave(cliente, clave);
    if (previa) return { previa };

    const expiradas = await expirarVencidas(cliente);

    // Candados en orden fijo (cancha → cliente) para que dos operaciones nunca se esperen mutuamente.
    const cancha = (await cliente.query('SELECT id, activa FROM canchas WHERE id = $1 FOR UPDATE', [canchaId])).rows[0];
    const usuario = (await cliente.query(
      `SELECT id, nombres, apellidos, celular, rol, estado,
              (bloqueado_reservas_hasta IS NOT NULL AND bloqueado_reservas_hasta > now()) AS bloqueado,
              bloqueado_reservas_hasta
       FROM usuarios WHERE id = $1 FOR UPDATE`,
      [usuarioId],
    )).rows[0];

    // Si llegaron dos envíos iguales a la vez, el segundo esperó el candado: ahora ya ve la reserva del primero.
    const repetida = await buscarPorClave(cliente, clave);
    if (repetida) return { previa: repetida, expiradas };

    if (!usuario || usuario.rol !== 'CLIENTE') {
      throw new ErrorReserva('Solo los clientes pueden reservar desde aquí.', 403);
    }
    if (usuario.estado !== 'ACTIVO') {
      throw new ErrorReserva('Tu cuenta está suspendida y no puede reservar. Comunícate con el complejo.', 403);
    }
    if (usuario.bloqueado) {
      const hasta = DateTime.fromJSDate(usuario.bloqueado_reservas_hasta, { zone: ZONA }).setLocale('es-PE').toFormat("dd/MM/yyyy 'a las' HH:mm");
      throw new ErrorReserva(`Por varias reservas sin pagar, no puedes reservar hasta el ${hasta}.`, 403);
    }
    if (!cancha || !cancha.activa) {
      throw new ErrorReserva('Esa cancha no existe o no está disponible.', 404);
    }

    const datos = await prepararReserva({ canchaId, fecha, inicio, horas }, cliente);

    const limites = (await cliente.query(
      `SELECT count(*) FILTER (WHERE upper(rango) > now())::int AS activas,
              count(*) FILTER (WHERE estado = 'PENDIENTE_PAGO')::int AS pendientes
       FROM reservas WHERE cliente_id = $1 AND estado = ANY($2)`,
      [usuarioId, ESTADOS_ACTIVOS],
    )).rows[0];
    if (limites.pendientes >= 1) {
      throw new ErrorReserva('Ya tienes una reserva pendiente de pago. Págala o cancélala antes de hacer otra.');
    }
    if (limites.activas >= MAX_RESERVAS_ACTIVAS) {
      throw new ErrorReserva(`Puedes tener como máximo ${MAX_RESERVAS_ACTIVAS} reservas activas a la vez.`);
    }

    await verificarRangoLibre(cliente, canchaId, datos.desde, datos.hasta);

    // El precio que vale es el del servidor. Si cambió desde el resumen, se avisa y se reconfirma.
    if (totalVisto !== datos.precio.total) {
      throw new ErrorPrecioCambiado(datos.precio.total);
    }

    const exigeAdelanto = datos.config.exige_adelanto;
    try {
      const { rows } = await cliente.query(
        `INSERT INTO reservas (cancha_id, cliente_id, cliente_nombre, cliente_celular, rango, horas,
                               precio_total, monto_adelanto, estado, metodo_pago, expira_en,
                               clave_idempotencia, creado_por)
         VALUES ($1, $2, $3, $4, tstzrange($5::timestamptz, $6::timestamptz, '[)'), $7, $8, $9, $10, $11,
                 CASE WHEN $10 = 'PENDIENTE_PAGO' THEN now() + make_interval(mins => $12) END, $13, $2)
         RETURNING id`,
        [
          canchaId, usuarioId, `${usuario.nombres} ${usuario.apellidos}`, usuario.celular,
          datos.desde.toISO(), datos.hasta.toISO(), horas, datos.precio.total, datos.precio.adelanto,
          exigeAdelanto ? 'PENDIENTE_PAGO' : 'CONFIRMADA', exigeAdelanto ? 'YAPE' : 'EFECTIVO',
          datos.config.minutos_pago, clave,
        ],
      );
      return { id: rows[0].id, datos, expiradas };
    } catch (error) {
      // Red de seguridad: si otra petición ganó la carrera, la base rechaza el cruce.
      if (error.code === '23P01') throw new ErrorReserva(MENSAJE_CRUCE, 409);
      throw error;
    }
  });

  // Los avisos de tiempo real salen DESPUÉS de confirmar la transacción.
  for (const r of resultado.expiradas ?? []) {
    avisarCambioHorario({ canchaId: r.cancha_id, inicio: r.inicio, fin: r.fin, motivo: 'reserva-expirada' });
  }
  if (resultado.previa) {
    if (resultado.previa.cliente_id !== usuarioId) {
      throw new ErrorReserva('No pudimos procesar la reserva. Vuelve a elegir el horario.');
    }
    return { id: resultado.previa.id, repetida: true };
  }
  avisarCambioHorario({
    canchaId, inicio: resultado.datos.desde.toJSDate(), fin: resultado.datos.hasta.toJSDate(), motivo: 'reserva-creada',
  });
  return { id: resultado.id, repetida: false };
}

export async function listarReservasCliente(usuarioId) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNAS} FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.cliente_id = $1 ORDER BY lower(r.rango) DESC LIMIT 50`,
    [usuarioId],
  );
  return rows;
}

/** Una reserva SOLO si es del cliente que la pide (evita IDOR: cambiar el id en la URL). */
export async function obtenerReservaCliente(id, usuarioId, db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNAS} FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.id = $1 AND r.cliente_id = $2`,
    [id, usuarioId],
  );
  return rows[0] ?? null;
}

/**
 * ¿Puede el cliente cancelar? y ¿con devolución del adelanto? (Sección 7 y decisión 5.)
 * - PENDIENTE_PAGO: sí, sin devolución (aún no pagó).
 * - CONFIRMADA: solo hasta `horas_cancelacion` antes; devolución si faltan ≥ `horas_devolucion`
 *   y hubo adelanto.
 */
export function politicaCancelacion(reserva, config, ahora = ahoraLima()) {
  const inicio = DateTime.fromJSDate(reserva.inicio, { zone: ZONA });
  const horasFaltan = inicio.diff(ahora, 'hours').hours;
  if (reserva.estado === 'PENDIENTE_PAGO') {
    return { puede: true, devolucion: 'NO_APLICA' };
  }
  if (reserva.estado !== 'CONFIRMADA') {
    return { puede: false, razon: 'Esta reserva ya no se puede cancelar.' };
  }
  if (horasFaltan < config.horas_cancelacion) {
    return { puede: false, razon: `Solo puedes cancelar hasta ${config.horas_cancelacion} h antes del inicio. Comunícate con el complejo.` };
  }
  const conDevolucion = Number(reserva.monto_adelanto) > 0 && horasFaltan >= config.horas_devolucion;
  return { puede: true, devolucion: conDevolucion ? 'PENDIENTE' : 'NO_APLICA' };
}

export async function cancelarReservaCliente(id, usuarioId) {
  const reserva = await enTransaccion(async (cliente) => {
    // Candado sobre la fila: si el encargado la está cambiando a la vez, uno espera al otro.
    const propia = await cliente.query('SELECT 1 FROM reservas WHERE id = $1 AND cliente_id = $2 FOR UPDATE', [id, usuarioId]);
    if (!propia.rows.length) return null;
    const vigente = await obtenerReservaCliente(id, usuarioId, cliente);
    const politica = politicaCancelacion(vigente, await obtenerConfiguracion(cliente));
    if (!politica.puede || !transicionPermitida(vigente.estado, 'CANCELADA_CLIENTE')) {
      throw new ErrorReserva(politica.razon ?? 'Esta reserva ya no se puede cancelar.');
    }
    await cliente.query(
      `UPDATE reservas SET estado = 'CANCELADA_CLIENTE', devolucion = $2, actualizado_en = now() WHERE id = $1`,
      [id, politica.devolucion],
    );
    await registrarEnBitacora({
      usuarioId, accion: 'CANCELAR_RESERVA_CLIENTE', entidad: 'reservas', entidadId: id,
      detalle: { estadoAnterior: vigente.estado, devolucion: politica.devolucion },
    }, cliente);
    return { ...vigente, devolucion: politica.devolucion };
  });
  if (reserva) {
    avisarCambioHorario({ canchaId: reserva.cancha_id, inicio: reserva.inicio, fin: reserva.fin, motivo: 'reserva-cancelada' });
  }
  return reserva;
}
