// Canchas y disponibilidad: las ve cualquier visitante, sin iniciar sesión.
import { Router } from 'express';
import { listarCanchas } from '../services/canchas.js';
import { obtenerDisponibilidad } from '../services/disponibilidad.js';
import { TIPOS_CANCHA } from '../validators/negocio.js';
import { hoyISO } from '../config/tiempo.js';
import { fecha as formatoFecha } from '../config/formato.js';

export const rutasCanchasPublicas = Router();

const idDeRuta = (texto) => (/^\d{1,12}$/.test(texto) ? Number(texto) : null);

/** Fechas que se pueden elegir (hoy … hoy + ventana), con etiquetas cortas para los botones. */
export function fechasElegibles({ desde, hasta }) {
  const fechas = [];
  for (let dia = desde; dia <= hasta; dia = dia.plus({ days: 1 })) {
    const diferencia = Math.round(dia.diff(desde, 'days').days);
    fechas.push({
      iso: dia.toISODate(),
      nombre: diferencia === 0 ? 'Hoy' : diferencia === 1 ? 'Mañana' : dia.setLocale('es-PE').toFormat('cccc'),
      numero: dia.setLocale('es-PE').toFormat('d LLL').toLowerCase().replace('.', ''),
    });
  }
  return fechas;
}

/** Lo que necesitan las vistas que muestran las horas de una cancha (portada, grilla y grilla tras un cruce). */
export async function datosDeGrilla(disponibilidad) {
  return {
    titulo: disponibilidad.cancha.nombre,
    canchas: await listarCanchas({ soloActivas: true }),
    ...disponibilidad,
    fechas: fechasElegibles(disponibilidad.ventana),
  };
}

rutasCanchasPublicas.get('/canchas', async (req, res) => {
  res.render('canchas/lista', { titulo: 'Canchas', canchas: await listarCanchas({ soloActivas: true }), tipos: TIPOS_CANCHA });
});

rutasCanchasPublicas.get('/canchas/:id', async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  const fecha = typeof req.query.fecha === 'string' ? req.query.fecha : hoyISO();
  const disponibilidad = await obtenerDisponibilidad(id, fecha);
  if (!disponibilidad) return next(); // no existe o está inactiva → 404

  if (disponibilidad.fechaInvalida) {
    const { desde, hasta } = disponibilidad.ventana;
    req.avisar(`Puedes ver y reservar desde hoy hasta el ${formatoFecha(hasta)}. Elige una fecha de esa lista.`);
    return res.redirect(`/canchas/${id}?fecha=${desde.toISODate()}`);
  }

  res.render('canchas/grilla', await datosDeGrilla(disponibilidad));
});

// Versión JSON de la grilla. La usará el navegador para refrescarse en tiempo real (Fase 7).
// Solo estados de cada hora: nunca nombre, celular ni datos de quien reservó.
rutasCanchasPublicas.get('/api/canchas/:id/disponibilidad', async (req, res) => {
  const id = idDeRuta(req.params.id);
  const disponibilidad = id && await obtenerDisponibilidad(id, String(req.query.fecha ?? hoyISO()));
  if (!disponibilidad) return res.status(404).json({ error: 'Cancha no encontrada' });
  if (disponibilidad.fechaInvalida) return res.status(400).json({ error: 'Fecha fuera del rango permitido' });
  const { fecha, abierto, bloques } = disponibilidad;
  res.json({ canchaId: id, fecha, abierto, bloques });
});
