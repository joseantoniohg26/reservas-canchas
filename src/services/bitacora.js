// Bitácora: tabla de solo inserción (la base impide modificar o borrar).
import { pool } from '../db/pool.js';

/**
 * Registra una acción. `db` puede ser el pool o un cliente dentro de una transacción,
 * así la entrada se guarda (o se deshace) junto con la operación que la originó.
 */
export async function registrarEnBitacora({ usuarioId = null, accion, entidad, entidadId = null, detalle = {} }, db = pool) {
  await db.query(
    `INSERT INTO bitacora (usuario_id, accion, entidad, entidad_id, detalle)
     VALUES ($1, $2, $3, $4, $5)`,
    [usuarioId, accion, entidad, entidadId, JSON.stringify(detalle)],
  );
}
