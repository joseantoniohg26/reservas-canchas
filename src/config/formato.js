// Formatos para mostrar en pantalla. Siempre en hora de Lima y en español.
import { DateTime } from 'luxon';
import { ZONA } from './tiempo.js';

const enLima = (momento) =>
  (momento instanceof Date ? DateTime.fromJSDate(momento) : momento).setZone(ZONA).setLocale('es-PE');

/** "Sáb 20/12/2026" */
export const fecha = (momento) => {
  const texto = enLima(momento).toFormat('ccc dd/MM/yyyy');
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

/** "18:00" */
export const horaDe = (momento) => enLima(momento).toFormat('HH:mm');

/** 8 → "08:00", 24 → "24:00" */
export const hora = (numero) => `${String(numero).padStart(2, '0')}:00`;

/** "sáb 20/12/2026 · 18:00–20:00". Si termina otro día, lo muestra completo. */
export function rango(inicio, fin) {
  const a = enLima(inicio);
  const b = enLima(fin);
  const mismoDia = a.hasSame(b, 'day') || (b.hour === 0 && b.minute === 0 && a.plus({ days: 1 }).hasSame(b, 'day'));
  const finTexto = b.hour === 0 && mismoDia ? '24:00' : horaDe(b);
  return mismoDia ? `${fecha(a)} · ${horaDe(a)}–${finTexto}` : `${fecha(a)} ${horaDe(a)} → ${fecha(b)} ${horaDe(b)}`;
}

/** "60.00" → "S/ 60.00" */
export const soles = (monto) => `S/ ${monto}`;

/** "2026-12-20" → DateTime de ese día en Lima (para mostrar fechas que llegan como texto). */
export const fechaISO = (texto) => DateTime.fromISO(texto, { zone: ZONA });
