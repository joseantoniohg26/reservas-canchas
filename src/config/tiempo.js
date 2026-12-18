// Todas las reglas de negocio trabajan en hora de Lima.
// El servidor en AWS corre en UTC, así que NUNCA se usa `new Date()`
// para decidir algo: siempre se pasa por estas funciones.
import { DateTime } from 'luxon';

export const ZONA = 'America/Lima';

/** Momento actual en Lima. */
export function ahora() {
  return DateTime.now().setZone(ZONA);
}

/** Fecha de hoy en Lima, formato YYYY-MM-DD. */
export function hoyISO() {
  return ahora().toISODate();
}

/**
 * Convierte "YYYY-MM-DD" en el inicio de ese día en Lima.
 * Devuelve null si el texto no es una fecha real (31/02, mes 13, otro formato…).
 * `referencia` es el "ahora" con el que se juzgan los años absurdos (las pruebas pasan uno fijo).
 */
export function parsearFecha(texto, referencia = ahora()) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    return null;
  }
  const fecha = DateTime.fromFormat(texto, 'yyyy-MM-dd', { zone: ZONA });
  if (!fecha.isValid) {
    return null;
  }
  // Rechaza años absurdos aunque sean fechas válidas de calendario.
  const anioActual = referencia.year;
  if (fecha.year < anioActual - 1 || fecha.year > anioActual + 1) {
    return null;
  }
  return fecha.startOf('day');
}

/** Momento exacto de una hora en punto (0–24) de una fecha "YYYY-MM-DD" en Lima. */
export function momentoDeHora(fechaISO, hora) {
  const dia = parsearFecha(fechaISO);
  if (!dia || !Number.isInteger(hora) || hora < 0 || hora > 24) {
    return null;
  }
  return dia.plus({ hours: hora });
}

/** Día de la semana de una fecha: 1 = lunes … 7 = domingo (igual que la tabla horarios_atencion). */
export function diaSemana(fechaISO) {
  const dia = parsearFecha(fechaISO);
  return dia ? dia.weekday : null;
}

/** Formato legible para mostrar en pantalla: "mié 17/12/2026 18:00". */
export function formatoCorto(momento) {
  return DateTime.fromJSDate(momento instanceof Date ? momento : momento.toJSDate())
    .setZone(ZONA)
    .setLocale('es-PE')
    .toFormat('ccc dd/MM/yyyy HH:mm');
}
