// Deja la base de pruebas vacía y con el esquema recién migrado.
import { pool } from '../../src/db/pool.js';
import { migrar } from '../../src/db/migrar.js';

export async function reiniciarBD() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrar(pool, { silencioso: true });
}

export { pool };
