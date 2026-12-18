// Horario de atención por día de la semana.
import { DateTime } from 'luxon';
import { pool, enTransaccion } from '../db/pool.js';
import { ZONA } from '../config/tiempo.js';
import { registrarEnBitacora } from './bitacora.js';
import { ErrorConflicto } from './errores.js';
import { reservasActivasFuturas, bloquearCanchas } from './consultas-reservas.js';
import { avisarCambioHorario } from './eventos.js';

export async function listarHorarios(db = pool) {
  const { rows } = await db.query('SELECT dia_semana, abierto, apertura, cierre FROM horarios_atencion ORDER BY dia_semana');
  return rows;
}

/**
 * ¿La reserva queda fuera del horario de su día? Se calcula en hora de Lima.
 * Ejemplo: reserva el sábado 21:00–23:00 y el sábado nuevo cierra a las 22 → queda fuera.
 */
export function quedaFueraDelHorario(reserva, horarioPorDia) {
  const inicio = DateTime.fromJSDate(reserva.inicio, { zone: ZONA });
  const fin = DateTime.fromJSDate(reserva.fin, { zone: ZONA });
  const dia = horarioPorDia.get(inicio.weekday);
  const horaInicio = inicio.hour;
  // Horas desde la medianoche del día de inicio: una reserva que termina a las 00:00 da 24.
  const horaFin = fin.diff(inicio.startOf('day'), 'hours').hours;
  return !dia.abierto || horaInicio < dia.apertura || horaFin > dia.cierre;
}

/**
 * Guarda los 7 días. Si alguna reserva futura activa quedaría fuera del nuevo horario,
 * NO se guarda nada y se devuelve la lista de esas reservas (ErrorConflicto).
 */
export async function guardarHorarios(dias, usuarioId) {
  await enTransaccion(async (cliente) => {
    // Candado sobre todas las canchas: mientras se revisa, nadie puede reservar.
    await bloquearCanchas(cliente);
    const antes = await listarHorarios(cliente);

    const horarioPorDia = new Map(dias.map((d) => [d.dia_semana, d]));
    const afectadas = (await reservasActivasFuturas(cliente)).filter((r) => quedaFueraDelHorario(r, horarioPorDia));
    if (afectadas.length) {
      throw new ErrorConflicto(
        'No se guardó el horario: estas reservas quedarían fuera. Cancélalas o ajusta el horario.',
        afectadas,
      );
    }

    for (const d of dias) {
      await cliente.query(
        'UPDATE horarios_atencion SET abierto = $2, apertura = $3, cierre = $4 WHERE dia_semana = $1',
        [d.dia_semana, d.abierto, d.apertura, d.cierre],
      );
    }
    await registrarEnBitacora({
      usuarioId, accion: 'CAMBIO_HORARIOS', entidad: 'horarios_atencion', detalle: { antes, despues: dias },
    }, cliente);
  });
  avisarCambioHorario({ motivo: 'horario-cambiado' });
}
