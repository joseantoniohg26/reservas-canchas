// Gestión de reservas desde el panel (Encargado y Dueño): el día, reserva manual y devoluciones.
import { DateTime } from 'luxon';
import { pool, enTransaccion } from '../db/pool.js';
import { ahora as ahoraLima, ZONA, parsearFecha } from '../config/tiempo.js';
import { transicionPermitida } from './transiciones.js';
import { registrarEnBitacora } from './bitacora.js';
import { avisarCambioHorario, eventos } from './eventos.js';
import { ErrorReserva } from './errores.js';
import { prepararReserva, verificarRangoLibre, MENSAJE_CRUCE } from './reservas.js';
import { expirarVencidas } from './expiracion.js';

export const MINUTOS_PARA_NO_ASISTIO = 15;
export const INASISTENCIAS_PARA_SUSPENDER = 2;

const COLUMNAS = `r.id, r.cancha_id, c.nombre AS cancha, lower(r.rango) AS inicio, upper(r.rango) AS fin, r.horas,
                  r.cliente_id, r.cliente_nombre, r.cliente_celular, r.precio_total, r.monto_adelanto, r.estado,
                  r.metodo_pago, r.numero_operacion, r.devolucion, r.motivo`;

/** Reservas de un día (todas, para ver también las canceladas), por cancha y hora. */
export async function reservasDelDia(fechaTexto) {
  const dia = parsearFecha(fechaTexto);
  if (!dia) return null;
  const { rows } = await pool.query(
    `SELECT ${COLUMNAS} FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.rango && tstzrange($1::timestamptz, $2::timestamptz, '[)')
     ORDER BY c.nombre, lower(r.rango)`,
    [dia.toISO(), dia.plus({ days: 1 }).toISO()],
  );
  return rows;
}

/** Bloquea la reserva, valida la transición y aplica `cambio`. Avisa en tiempo real tras el COMMIT. */
async function cambiarEstado(id, hacia, adminId, cambio) {
  const resultado = await enTransaccion(async (cliente) => {
    const { rows } = await cliente.query(
      `SELECT r.id, r.cancha_id, r.cliente_id, r.estado, r.monto_adelanto, r.numero_operacion,
              lower(r.rango) AS inicio, upper(r.rango) AS fin
       FROM reservas r WHERE r.id = $1 FOR UPDATE`,
      [id],
    );
    const reserva = rows[0];
    if (!reserva) return null;
    if (!transicionPermitida(reserva.estado, hacia)) {
      throw new ErrorReserva('Esta reserva ya cambió de estado. Actualiza la página.', 409);
    }
    const extra = await cambio(cliente, reserva);
    await registrarEnBitacora({
      usuarioId: adminId, accion: extra.accion, entidad: 'reservas', entidadId: id,
      detalle: { estadoAnterior: reserva.estado, estadoNuevo: hacia, ...extra.detalle },
    }, cliente);
    return { ...reserva, ...extra };
  });
  if (resultado) {
    avisarCambioHorario({ canchaId: resultado.cancha_id, inicio: resultado.inicio, fin: resultado.fin, motivo: `reserva-${hacia.toLowerCase()}` });
    eventos.emit('reserva:actualizada', { reservaId: id, clienteId: resultado.cliente_id, estado: hacia });
  }
  return resultado;
}

const minutosDesdeInicio = (reserva) =>
  ahoraLima().diff(DateTime.fromJSDate(reserva.inicio, { zone: ZONA }), 'minutes').minutes;

/** Completada: solo desde la hora de inicio. */
export function marcarCompletada(id, adminId) {
  return cambiarEstado(id, 'COMPLETADA', adminId, async (cliente, reserva) => {
    if (minutosDesdeInicio(reserva) < 0) {
      throw new ErrorReserva('Solo se puede marcar como completada desde la hora de inicio.');
    }
    await cliente.query("UPDATE reservas SET estado = 'COMPLETADA', actualizado_en = now() WHERE id = $1", [id]);
    return { accion: 'COMPLETAR_RESERVA', detalle: {} };
  });
}

/**
 * No asistió: desde inicio + 15 min. Sin devolución. Suma una inasistencia al cliente;
 * con 2, su cuenta queda SUSPENDIDA hasta que un admin la reactive.
 */
export function marcarNoAsistio(id, adminId) {
  return cambiarEstado(id, 'NO_ASISTIO', adminId, async (cliente, reserva) => {
    if (minutosDesdeInicio(reserva) < MINUTOS_PARA_NO_ASISTIO) {
      throw new ErrorReserva(`Solo se puede marcar "no asistió" desde ${MINUTOS_PARA_NO_ASISTIO} minutos después del inicio.`);
    }
    await cliente.query("UPDATE reservas SET estado = 'NO_ASISTIO', devolucion = 'NO_APLICA', actualizado_en = now() WHERE id = $1", [id]);
    let suspendido = false;
    if (reserva.cliente_id) {
      const { rows } = await cliente.query(
        `UPDATE usuarios SET inasistencias = inasistencias + 1,
                estado = CASE WHEN inasistencias + 1 >= $2 AND estado = 'ACTIVO' THEN 'SUSPENDIDO' ELSE estado END
         WHERE id = $1 RETURNING estado`,
        [reserva.cliente_id, INASISTENCIAS_PARA_SUSPENDER],
      );
      suspendido = rows[0]?.estado === 'SUSPENDIDO';
    }
    return { accion: 'MARCAR_NO_ASISTIO', detalle: { clienteSuspendido: suspendido }, suspendido };
  });
}

/**
 * Cancelación por el complejo, con motivo. Si el cliente ya había pagado algo
 * (en verificación o confirmada con adelanto), la devolución queda PENDIENTE.
 */
export function cancelarPorAdmin(id, adminId, motivo) {
  return cambiarEstado(id, 'CANCELADA_ADMIN', adminId, async (cliente, reserva) => {
    const huboPago = reserva.estado !== 'PENDIENTE_PAGO' && Number(reserva.monto_adelanto) > 0;
    const devolucion = huboPago ? 'PENDIENTE' : 'NO_APLICA';
    await cliente.query(
      "UPDATE reservas SET estado = 'CANCELADA_ADMIN', motivo = $2, devolucion = $3, actualizado_en = now() WHERE id = $1",
      [id, motivo, devolucion],
    );
    return { accion: 'CANCELAR_RESERVA_ADMIN', detalle: { motivo, devolucion }, devolucion };
  });
}

/**
 * Reserva manual (cliente sin cuenta, por teléfono o en el local). Mismas reglas de fecha,
 * horario y anticipación, y la misma protección contra cruce. Queda CONFIRMADA (decisión 6).
 */
export async function crearReservaManual({ adminId, nombre, celular, canchaId, fecha, inicio, horas, metodoPago, numeroOperacion, clave }) {
  const resultado = await enTransaccion(async (cliente) => {
    const previa = (await cliente.query('SELECT id FROM reservas WHERE clave_idempotencia = $1', [clave])).rows[0];
    if (previa) return { id: previa.id, repetida: true };

    const { expiradas } = await expirarVencidas(cliente);
    const cancha = (await cliente.query('SELECT id, activa FROM canchas WHERE id = $1 FOR UPDATE', [canchaId])).rows[0];
    if (!cancha || !cancha.activa) throw new ErrorReserva('Esa cancha no existe o no está disponible.', 404);
    const datos = await prepararReserva({ canchaId, fecha, inicio, horas }, cliente);
    await verificarRangoLibre(cliente, canchaId, datos.desde, datos.hasta);

    const adelanto = metodoPago === 'YAPE' ? datos.precio.adelanto : '0.00';
    try {
      const { rows } = await cliente.query(
        `INSERT INTO reservas (cancha_id, cliente_id, cliente_nombre, cliente_celular, rango, horas, precio_total,
                               monto_adelanto, estado, numero_operacion, metodo_pago, clave_idempotencia, creado_por)
         VALUES ($1, NULL, $2, $3, tstzrange($4::timestamptz, $5::timestamptz, '[)'), $6, $7, $8, 'CONFIRMADA', $9, $10, $11, $12)
         RETURNING id`,
        [canchaId, nombre, celular, datos.desde.toISO(), datos.hasta.toISO(), horas, datos.precio.total, adelanto,
          metodoPago === 'YAPE' ? numeroOperacion : null, metodoPago, clave, adminId],
      );
      await registrarEnBitacora({
        usuarioId: adminId, accion: 'RESERVA_MANUAL', entidad: 'reservas', entidadId: rows[0].id,
        detalle: { metodoPago, total: datos.precio.total },
      }, cliente);
      return { id: rows[0].id, repetida: false, datos, expiradas };
    } catch (error) {
      if (error.code === '23P01') throw new ErrorReserva(MENSAJE_CRUCE, 409);
      if (error.code === '23505' && error.constraint === 'reservas_numero_operacion_key') {
        throw new ErrorReserva('Ese número de operación ya está registrado en otra reserva.');
      }
      throw error;
    }
  });
  for (const r of resultado.expiradas ?? []) {
    avisarCambioHorario({ canchaId: r.cancha_id, inicio: r.inicio, fin: r.fin, motivo: 'reserva-expirada' });
  }
  if (!resultado.repetida) {
    avisarCambioHorario({ canchaId, inicio: resultado.datos.desde.toJSDate(), fin: resultado.datos.hasta.toJSDate(), motivo: 'reserva-creada' });
  }
  return { id: resultado.id, repetida: resultado.repetida };
}

// ---------- Devoluciones ----------
export async function listarDevolucionesPendientes() {
  const { rows } = await pool.query(
    `SELECT ${COLUMNAS}, r.actualizado_en FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.devolucion = 'PENDIENTE' ORDER BY r.actualizado_en`,
  );
  return rows;
}

/** El admin devolvió el adelanto (fuera del sistema, por Yape o en efectivo): PENDIENTE → DEVUELTA. */
export async function marcarDevuelta(id, adminId) {
  return enTransaccion(async (cliente) => {
    const { rows } = await cliente.query(
      `UPDATE reservas SET devolucion = 'DEVUELTA', actualizado_en = now()
       WHERE id = $1 AND devolucion = 'PENDIENTE' RETURNING id, monto_adelanto`,
      [id],
    );
    if (!rows[0]) return null;
    await registrarEnBitacora({
      usuarioId: adminId, accion: 'MARCAR_DEVOLUCION', entidad: 'reservas', entidadId: id, detalle: { monto: rows[0].monto_adelanto },
    }, cliente);
    return rows[0];
  });
}
