// Rutas que puede ver cualquier visitante, sin iniciar sesión.
import { Router } from 'express';
import { pool } from '../db/pool.js';
import { listarCanchas } from '../services/canchas.js';
import { listarHorarios } from '../services/horarios.js';
import { obtenerDisponibilidad } from '../services/disponibilidad.js';
import { calcularPrecio } from '../services/precios.js';
import { NOMBRES_DIAS } from '../validators/negocio.js';
import { ahora, hoyISO } from '../config/tiempo.js';
import { laHora } from '../config/formato.js';
import { datosDeGrilla } from './canchas-publicas.js';

export const rutasPublicas = Router();

// La portada muestra las horas de hoy de la primera cancha, listas para reservar.
rutasPublicas.get('/', async (req, res) => {
  const [primera] = await listarCanchas({ soloActivas: true });
  const disponibilidad = primera && await obtenerDisponibilidad(primera.id, hoyISO());
  // Ejemplo de cuánto se adelanta, con el precio de verdad de la primera hora de noche.
  const { negocio } = res.locals;
  res.render('inicio', {
    ...(disponibilidad ? await datosDeGrilla(disponibilidad) : { cancha: null }),
    titulo: 'Horas libres',
    ejemplo: primera && { hora: laHora(negocio.hora_nocturna), ...calcularPrecio(primera, negocio.hora_nocturna, 1, negocio) },
    horarios: await listarHorarios(),
    nombresDias: NOMBRES_DIAS,
  });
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
