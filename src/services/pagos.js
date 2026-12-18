// Pago del adelanto: el cliente registra su número de operación Yape/Plin y el encargado lo verifica.
import { pool, enTransaccion } from '../db/pool.js';
import { transicionPermitida } from './transiciones.js';
import { registrarEnBitacora } from './bitacora.js';
import { avisarCambioHorario, eventos } from './eventos.js';
import { ErrorReserva } from './errores.js';

/** Toma la fila con candado (FOR UPDATE): dos encargados no pueden procesar el mismo pago a la vez. */
async function bloquearReserva(db, id) {
  const { rows } = await db.query(
    `SELECT id, cancha_id, cliente_id, estado, numero_operacion, lower(rango) AS inicio, upper(rango) AS fin,
            (expira_en IS NOT NULL AND expira_en <= now()) AS vencida
     FROM reservas WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0] ?? null;
}

function exigirTransicion(reserva, hacia) {
  if (!transicionPermitida(reserva.estado, hacia)) {
    throw new ErrorReserva('Esta reserva ya fue procesada o cambió de estado. Actualiza la página.', 409);
  }
}

/**
 * El cliente registra el número de operación. Solo si la reserva es suya, está PENDIENTE_PAGO
 * y no venció. El número es único en todo el sistema: un mismo pago no sirve para dos reservas.
 */
export async function registrarPago(id, clienteId, numeroOperacion) {
  const reserva = await enTransaccion(async (cliente) => {
    const actual = await bloquearReserva(cliente, id);
    if (!actual || actual.cliente_id !== clienteId) return null; // ajena: como si no existiera
    exigirTransicion(actual, 'EN_VERIFICACION');
    if (actual.vencida) {
      throw new ErrorReserva('Se acabó el tiempo para pagar y la reserva se liberó. Haz una nueva reserva.');
    }
    try {
      await cliente.query(
        `UPDATE reservas SET estado = 'EN_VERIFICACION', numero_operacion = $2, actualizado_en = now() WHERE id = $1`,
        [id, numeroOperacion],
      );
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'reservas_numero_operacion_key') {
        throw new ErrorReserva('Ese número de operación ya fue registrado. Revisa el número en tu Yape.');
      }
      throw error;
    }
    return actual;
  });
  if (reserva) eventos.emit('pago:por-verificar', { reservaId: id });
  return reserva;
}

/** Pagos que esperan revisión, del más antiguo al más nuevo (el panel muestra cuántos hay). */
export async function listarPagosPorVerificar() {
  const { rows } = await pool.query(
    `SELECT r.id, c.nombre AS cancha, lower(r.rango) AS inicio, upper(r.rango) AS fin, r.cliente_nombre,
            r.cliente_celular, r.monto_adelanto, r.precio_total, r.numero_operacion, r.actualizado_en
     FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.estado = 'EN_VERIFICACION'
     ORDER BY r.actualizado_en`,
  );
  return rows;
}

export async function contarPagosPorVerificar() {
  const { rows } = await pool.query("SELECT count(*)::int AS total FROM reservas WHERE estado = 'EN_VERIFICACION'");
  return rows[0].total;
}

/** "Pago recibido": EN_VERIFICACION → CONFIRMADA. */
export async function confirmarPago(id, adminId) {
  const reserva = await enTransaccion(async (cliente) => {
    const actual = await bloquearReserva(cliente, id);
    if (!actual) return null;
    exigirTransicion(actual, 'CONFIRMADA');
    await cliente.query("UPDATE reservas SET estado = 'CONFIRMADA', actualizado_en = now() WHERE id = $1", [id]);
    await registrarEnBitacora({
      usuarioId: adminId, accion: 'VERIFICAR_PAGO', entidad: 'reservas', entidadId: id,
      detalle: { numeroOperacion: actual.numero_operacion },
    }, cliente);
    return actual;
  });
  if (reserva) {
    avisarCambioHorario({ canchaId: reserva.cancha_id, inicio: reserva.inicio, fin: reserva.fin, motivo: 'pago-confirmado' });
    eventos.emit('reserva:actualizada', { reservaId: id, clienteId: reserva.cliente_id, estado: 'CONFIRMADA' });
  }
  return reserva;
}

/** "Pago no encontrado" con motivo: EN_VERIFICACION → RECHAZADA. El horario se libera. */
export async function rechazarPago(id, adminId, motivo) {
  const reserva = await enTransaccion(async (cliente) => {
    const actual = await bloquearReserva(cliente, id);
    if (!actual) return null;
    exigirTransicion(actual, 'RECHAZADA');
    await cliente.query(
      "UPDATE reservas SET estado = 'RECHAZADA', motivo = $2, actualizado_en = now() WHERE id = $1",
      [id, motivo],
    );
    await registrarEnBitacora({
      usuarioId: adminId, accion: 'RECHAZAR_PAGO', entidad: 'reservas', entidadId: id,
      detalle: { numeroOperacion: actual.numero_operacion, motivo },
    }, cliente);
    return actual;
  });
  if (reserva) {
    avisarCambioHorario({ canchaId: reserva.cancha_id, inicio: reserva.inicio, fin: reserva.fin, motivo: 'pago-rechazado' });
    eventos.emit('reserva:actualizada', { reservaId: id, clienteId: reserva.cliente_id, estado: 'RECHAZADA' });
  }
  return reserva;
}
