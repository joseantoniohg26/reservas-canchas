// Expiración de reservas no pagadas y antiabuso (sección 6).
import { registrarEnBitacora } from './bitacora.js';

export const EXPIRACIONES_PARA_BLOQUEO = 3; // 3 reservas expiradas…
export const DIAS_CONTEO = 7; // …en 7 días…
export const DIAS_BLOQUEO = 7; // …= 7 días sin poder reservar.

/**
 * Pasa a EXPIRADA toda reserva PENDIENTE_PAGO cuyo plazo venció y aplica el antiabuso
 * a sus clientes. Debe ejecutarse dentro de una transacción (`db` = cliente de la transacción).
 *
 * Es seguro aunque corra en varias instancias del servidor a la vez: el UPDATE es atómico,
 * así que cada reserva se expira una sola vez.
 *
 * Las reservas EN_VERIFICACION no se tocan: el cliente ya pagó y el encargado debe revisarlas.
 *
 * @returns {{ expiradas: Array, bloqueados: number[] }}
 */
export async function expirarVencidas(db) {
  const { rows: expiradas } = await db.query(
    `UPDATE reservas SET estado = 'EXPIRADA', actualizado_en = now()
     WHERE estado = 'PENDIENTE_PAGO' AND expira_en < now()
     RETURNING id, cancha_id, cliente_id, lower(rango) AS inicio, upper(rango) AS fin`,
  );

  const clientes = [...new Set(expiradas.map((r) => r.cliente_id).filter(Boolean))];
  const bloqueados = [];
  for (const clienteId of clientes) {
    const { rows } = await db.query(
      `UPDATE usuarios SET bloqueado_reservas_hasta = now() + make_interval(days => $2)
       WHERE id = $1
         AND (bloqueado_reservas_hasta IS NULL OR bloqueado_reservas_hasta < now())
         AND (SELECT count(*) FROM reservas
              WHERE cliente_id = $1 AND estado = 'EXPIRADA'
                AND actualizado_en > now() - make_interval(days => $3)) >= $4
       RETURNING id`,
      [clienteId, DIAS_BLOQUEO, DIAS_CONTEO, EXPIRACIONES_PARA_BLOQUEO],
    );
    if (rows.length) {
      bloqueados.push(clienteId);
      await registrarEnBitacora({
        usuarioId: null, accion: 'BLOQUEO_RESERVAS_AUTOMATICO', entidad: 'usuarios', entidadId: clienteId,
        detalle: { motivo: `${EXPIRACIONES_PARA_BLOQUEO} reservas expiradas en ${DIAS_CONTEO} días`, dias: DIAS_BLOQUEO },
      }, db);
    }
  }
  return { expiradas, bloqueados };
}
