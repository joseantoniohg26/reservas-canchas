// Bloqueos: rangos de fecha y hora en que una cancha (o todas) no se puede reservar.
import { pool, enTransaccion } from '../db/pool.js';
import { ahora } from '../config/tiempo.js';
import { registrarEnBitacora } from './bitacora.js';
import { ErrorValidacion, ErrorConflicto } from './errores.js';
import { reservasActivasEnRango, bloquearCanchas } from './consultas-reservas.js';
import { avisarCambioHorario } from './eventos.js';

/** Bloqueos que todavía no terminaron, del más próximo al más lejano. */
export async function listarBloqueosVigentes(db = pool) {
  const { rows } = await db.query(
    `SELECT b.id, b.cancha_id, c.nombre AS cancha, lower(b.rango) AS inicio, upper(b.rango) AS fin, b.motivo
     FROM bloqueos b LEFT JOIN canchas c ON c.id = b.cancha_id
     WHERE upper(b.rango) > now()
     ORDER BY lower(b.rango)`,
  );
  return rows;
}

/**
 * Crea un bloqueo. `inicio` y `fin` son DateTime de Luxon en hora de Lima, en horas en punto.
 * Si hay reservas activas en el rango, NO se crea y se devuelven (ErrorConflicto).
 */
export async function crearBloqueo({ canchaId, inicio, fin, motivo }, usuarioId) {
  // Se permite desde la hora en curso (por ejemplo, empezó a llover), nunca antes.
  if (inicio < ahora().startOf('hour')) {
    throw new ErrorValidacion('fecha_inicio', 'No se puede bloquear un horario que ya pasó');
  }

  const bloqueo = await enTransaccion(async (cliente) => {
    const canchas = await bloquearCanchas(cliente, canchaId);
    if (canchaId !== null && canchas.length === 0) {
      throw new ErrorValidacion('cancha_id', 'La cancha elegida no existe');
    }

    const afectadas = await reservasActivasEnRango(cliente, { canchaId, inicio: inicio.toISO(), fin: fin.toISO() });
    if (afectadas.length) {
      throw new ErrorConflicto(
        'No se creó el bloqueo: hay reservas activas en ese rango. Cancélalas primero.',
        afectadas,
      );
    }

    const { rows } = await cliente.query(
      `INSERT INTO bloqueos (cancha_id, rango, motivo, creado_por)
       VALUES ($1, tstzrange($2::timestamptz, $3::timestamptz, '[)'), $4, $5)
       RETURNING id, cancha_id, lower(rango) AS inicio, upper(rango) AS fin, motivo`,
      [canchaId, inicio.toISO(), fin.toISO(), motivo, usuarioId],
    );
    await registrarEnBitacora({
      usuarioId, accion: 'CREAR_BLOQUEO', entidad: 'bloqueos', entidadId: rows[0].id,
      detalle: { canchaId, inicio: inicio.toISO(), fin: fin.toISO(), motivo },
    }, cliente);
    return rows[0];
  });

  avisarCambioHorario({ canchaId, inicio: bloqueo.inicio, fin: bloqueo.fin, motivo: 'bloqueo-creado' });
  return bloqueo;
}

export async function eliminarBloqueo(id, usuarioId) {
  const bloqueo = await enTransaccion(async (cliente) => {
    const { rows } = await cliente.query(
      `DELETE FROM bloqueos WHERE id = $1
       RETURNING id, cancha_id, lower(rango) AS inicio, upper(rango) AS fin, motivo`,
      [id],
    );
    if (!rows[0]) return null;
    await registrarEnBitacora({
      usuarioId, accion: 'ELIMINAR_BLOQUEO', entidad: 'bloqueos', entidadId: id, detalle: rows[0],
    }, cliente);
    return rows[0];
  });
  if (bloqueo) {
    avisarCambioHorario({ canchaId: bloqueo.cancha_id, inicio: bloqueo.inicio, fin: bloqueo.fin, motivo: 'bloqueo-eliminado' });
  }
  return bloqueo;
}
