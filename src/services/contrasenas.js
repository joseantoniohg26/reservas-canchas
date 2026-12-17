// Contraseñas con bcrypt (costo 12). Nunca se guardan ni se registran en texto plano.
import bcrypt from 'bcrypt';
import { randomInt } from 'node:crypto';

export const COSTO_BCRYPT = 12;

export function cifrarPassword(password) {
  return bcrypt.hash(password, COSTO_BCRYPT);
}

export function compararPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

// Hash de una contraseña cualquiera: se compara contra él cuando el correo no existe,
// para que la respuesta tarde lo mismo y no revele qué correos están registrados.
export const HASH_FICTICIO = bcrypt.hashSync('contraseña-ficticia-para-igualar-tiempos', COSTO_BCRYPT);

/**
 * Contraseña temporal legible que cumple las reglas: p. ej. "Cancha-4821-Gol".
 * La usarán los admins (Fase 8) y el comando de emergencia (Fase 9).
 */
export function generarPasswordTemporal() {
  const palabras = ['Cancha', 'Arco', 'Pelota', 'Tribuna', 'Golazo', 'Pase', 'Corner', 'Remate'];
  const a = palabras[randomInt(palabras.length)];
  const b = palabras[randomInt(palabras.length)];
  return `${a}-${randomInt(1000, 10000)}-${b.toLowerCase()}`;
}
