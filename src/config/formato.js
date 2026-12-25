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

// ---------- Lo que ve el cliente: horas de 12, como se dicen en Perú ----------
// El espacio duro (\u00a0) evita que "8:00 p. m." o "S/ 50" se partan en dos líneas.
const mitadDelDia = (numero) => (numero % 24 < 12 ? 'a.\u00a0m.' : 'p.\u00a0m.');
const de12 = (numero) => numero % 12 || 12;

/** 20 → "8 p. m.", 24 → "medianoche" */
export const horaCorta = (numero) => (numero === 24 ? 'medianoche' : `${de12(numero)}\u00a0${mitadDelDia(numero)}`);

/** 13 → "la 1 p. m.", 20 → "las 8 p. m." */
export const laHora = (numero) => `${de12(numero) === 1 || numero === 24 ? 'la' : 'las'} ${horaCorta(numero)}`;

/** 20 → { hora: "8:00", mitad: "p. m." } (en la grilla van con tamaños distintos) */
export const horaPartida = (numero) => ({ hora: `${de12(numero)}:00`, mitad: mitadDelDia(numero) });

/** 20 → "8:00 p. m." */
export const hora12 = (numero) => `${de12(numero)}:00\u00a0${mitadDelDia(numero)}`;

/** (20, 21) → "8:00 a 9:00 p. m."; (11, 12) → "11:00 a. m. a 12:00 p. m." */
export const tramo = (desde, hasta) =>
  (mitadDelDia(desde) === mitadDelDia(hasta) ? `${de12(desde)}:00` : hora12(desde)) + ` a ${hora12(hasta)}`;

/** Hora de Lima (0 a 23) de un momento. */
export const horaNumero = (momento) => enLima(momento).hour;

/** "las 11:58 a. m.", "la 1:05 p. m." */
export const laHoraConMinutos = (momento) => `${de12(horaNumero(momento)) === 1 ? 'la' : 'las'} ${enLima(momento).toFormat('h:mm')}\u00a0${mitadDelDia(horaNumero(momento))}`;

/** "Viernes 25 de diciembre" */
export const fechaLarga = (momento) => {
  const texto = enLima(momento).toFormat("cccc d 'de' LLLL").toLowerCase();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

/**
 * Horario de la semana en frases cortas, juntando los días seguidos que son iguales:
 * ["Todos los días de 8 a. m. a 11 p. m."] o ["Lunes a sábado de …", "Domingo cerrado"].
 */
export function resumenHorario(horarios, nombresDias) {
  const grupos = [];
  for (const h of horarios) {
    const texto = h.abierto ? `de ${horaCorta(h.apertura)} a ${horaCorta(h.cierre)}` : 'cerrado';
    const nombre = nombresDias[h.dia_semana - 1];
    if (grupos.at(-1)?.texto === texto) grupos.at(-1).dias.push(nombre);
    else grupos.push({ dias: [nombre], texto });
  }
  if (grupos.length === 1) return [`Todos los días ${grupos[0].texto}`];
  return grupos.map(({ dias: [primero, ...resto], texto }) =>
    `${primero}${resto.length ? ` ${resto.length === 1 ? 'y' : 'a'} ${resto.at(-1).toLowerCase()}` : ''} ${texto}`);
}

/** "60.00" → "S/ 60"; "62.50" → "S/ 62.50" (para precios por hora; los montos a pagar van completos) */
export const solesCorto = (monto) => `S/\u00a0${String(monto).replace(/\.00$/, '')}`;

/** "60.00" → "S/ 60.00" */
export const soles = (monto) => `S/ ${monto}`;

/** "2026-12-20" → DateTime de ese día en Lima (para mostrar fechas que llegan como texto). */
export const fechaISO = (texto) => DateTime.fromISO(texto, { zone: ZONA });
