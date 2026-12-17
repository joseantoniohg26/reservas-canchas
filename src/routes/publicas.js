// Rutas que puede ver cualquier visitante, sin iniciar sesión.
import { Router } from 'express';
import { pool } from '../db/pool.js';
import { ahora } from '../config/tiempo.js';

export const rutasPublicas = Router();

rutasPublicas.get('/', (req, res) => {
  res.render('inicio', { titulo: 'Inicio' });
});

// Comprobación de salud: la usa el despliegue (y nosotros) para saber si la app y la BD responden.
// Se registra aparte, antes de todo lo que consulta la BD, para que responda aunque la BD esté caída.
export async function salud(req, res) {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, bd: 'conectada', hora_lima: ahora().toISO() });
  } catch (error) {
    console.error('Salud: la base de datos no responde:', error.message);
    res.status(503).json({ ok: false, bd: 'sin conexión', hora_lima: ahora().toISO() });
  }
}
