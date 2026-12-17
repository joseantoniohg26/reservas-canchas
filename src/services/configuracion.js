// Lectura de la configuración del negocio (tabla de una sola fila).
import { pool } from '../db/pool.js';

export async function obtenerConfiguracion(db = pool) {
  const { rows } = await db.query('SELECT * FROM configuracion WHERE id = 1');
  return rows[0];
}
