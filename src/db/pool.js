// Conexión a PostgreSQL. Un "pool" reutiliza conexiones abiertas en lugar de
// abrir una nueva por cada consulta.
import pg from 'pg';
import { env, esProduccion } from '../config/env.js';

// Los NUMERIC (montos) llegan como texto para no perder precisión con float.
// Los BIGINT (ids) se convierten a número: nunca pasarán de 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (valor) => Number.parseInt(valor, 10));

export function crearPool(connectionString = env.DATABASE_URL) {
  return new pg.Pool({
    connectionString,
    // Amazon RDS exige conexión cifrada; en local no hace falta.
    ssl: esProduccion ? { rejectUnauthorized: true } : false,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export const pool = crearPool();

pool.on('error', (error) => {
  // Una conexión inactiva se cortó (por ejemplo, reinicio de la BD).
  // El pool la reemplaza solo; solo se registra.
  console.error('Error en una conexión inactiva de PostgreSQL:', error.message);
});

/**
 * Ejecuta `trabajo(cliente)` dentro de una transacción.
 * Si algo falla, se deshace todo (ROLLBACK) y el error sigue su camino.
 */
export async function enTransaccion(trabajo, origen = pool) {
  const cliente = await origen.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await trabajo(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (error) {
    await cliente.query('ROLLBACK');
    throw error;
  } finally {
    cliente.release();
  }
}
