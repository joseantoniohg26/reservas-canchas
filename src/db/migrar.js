// Aplica en orden los archivos de src/db/migraciones que aún no se aplicaron.
// Se ejecuta en cada arranque (`npm start`), así el servidor en AWS queda siempre al día.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool as poolPrincipal } from './pool.js';

const CARPETA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migraciones');

// Número cualquiera pero fijo: identifica el candado de migraciones.
// Si dos instancias arrancan a la vez, la segunda espera a la primera.
const CANDADO_MIGRACIONES = 20261229;

export async function migrar(pool = poolPrincipal, { silencioso = false } = {}) {
  const log = silencioso ? () => {} : console.log;
  const cliente = await pool.connect();
  try {
    await cliente.query('SELECT pg_advisory_lock($1)', [CANDADO_MIGRACIONES]);
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        nombre      TEXT PRIMARY KEY,
        aplicada_en TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);

    const { rows } = await cliente.query('SELECT nombre FROM schema_migrations');
    const aplicadas = new Set(rows.map((fila) => fila.nombre));

    const archivos = (await readdir(CARPETA)).filter((nombre) => nombre.endsWith('.sql')).sort();
    const pendientes = archivos.filter((nombre) => !aplicadas.has(nombre));

    for (const nombre of pendientes) {
      const sql = await readFile(path.join(CARPETA, nombre), 'utf8');
      // Cada migración es todo o nada: si falla a medias, no queda nada aplicado.
      await cliente.query('BEGIN');
      try {
        await cliente.query(sql);
        await cliente.query('INSERT INTO schema_migrations (nombre) VALUES ($1)', [nombre]);
        await cliente.query('COMMIT');
        log(`Migración aplicada: ${nombre}`);
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw new Error(`Falló la migración ${nombre}: ${error.message}`, { cause: error });
      }
    }

    if (pendientes.length === 0) {
      log('La base de datos ya está al día.');
    }
    return pendientes;
  } finally {
    await cliente.query('SELECT pg_advisory_unlock($1)', [CANDADO_MIGRACIONES]).catch(() => {});
    cliente.release();
  }
}

// Si se ejecuta directamente (`npm run migrate`), migra y termina.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await migrar();
    await poolPrincipal.end();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
