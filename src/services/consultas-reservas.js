// Consultas de reservas que usan varias reglas del panel (horarios, bloqueos, canchas).
import { ESTADOS_ACTIVOS } from './estados.js';

const COLUMNAS = `r.id, r.cancha_id, c.nombre AS cancha, lower(r.rango) AS inicio, upper(r.rango) AS fin,
                  r.cliente_nombre, r.cliente_celular, r.estado`;

/** Reservas activas que todavía no terminaron. `canchaId` null = de todas las canchas. */
export async function reservasActivasFuturas(db, { canchaId = null } = {}) {
  const { rows } = await db.query(
    `SELECT ${COLUMNAS}
     FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.estado = ANY($1) AND upper(r.rango) > now()
       AND ($2::bigint IS NULL OR r.cancha_id = $2)
     ORDER BY lower(r.rango)`,
    [ESTADOS_ACTIVOS, canchaId],
  );
  return rows;
}

/** Reservas activas que se cruzan con [inicio, fin). `canchaId` null = de todas las canchas. */
export async function reservasActivasEnRango(db, { canchaId = null, inicio, fin }) {
  const { rows } = await db.query(
    `SELECT ${COLUMNAS}
     FROM reservas r JOIN canchas c ON c.id = r.cancha_id
     WHERE r.estado = ANY($1) AND r.rango && tstzrange($2::timestamptz, $3::timestamptz, '[)')
       AND ($4::bigint IS NULL OR r.cancha_id = $4)
     ORDER BY lower(r.rango)`,
    [ESTADOS_ACTIVOS, inicio, fin, canchaId],
  );
  return rows;
}

/**
 * Bloquea (FOR UPDATE) las filas de canchas: la de `canchaId`, o todas si es null.
 * Una reserva toma el mismo candado sobre su cancha, así que bloqueos, horarios
 * y reservas no pueden cruzarse aunque ocurran al mismo tiempo.
 * Siempre en el mismo orden (por id) para que dos operaciones no se esperen entre sí para siempre.
 */
export async function bloquearCanchas(db, canchaId = null) {
  const { rows } = await db.query(
    'SELECT id, activa FROM canchas WHERE ($1::bigint IS NULL OR id = $1) ORDER BY id FOR UPDATE',
    [canchaId],
  );
  return rows;
}
