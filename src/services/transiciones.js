// Máquina de estados de una reserva (sección 7 + decisión 5 del plan).
// Cualquier cambio de estado pasa por aquí: lo que no está en la tabla, se rechaza.

const TRANSICIONES = {
  PENDIENTE_PAGO: ['EN_VERIFICACION', 'EXPIRADA', 'CANCELADA_CLIENTE', 'CANCELADA_ADMIN'],
  EN_VERIFICACION: ['CONFIRMADA', 'RECHAZADA', 'CANCELADA_ADMIN'],
  CONFIRMADA: ['COMPLETADA', 'NO_ASISTIO', 'CANCELADA_CLIENTE', 'CANCELADA_ADMIN'],
  // Estados finales: no cambian nunca.
  EXPIRADA: [],
  RECHAZADA: [],
  COMPLETADA: [],
  NO_ASISTIO: [],
  CANCELADA_CLIENTE: [],
  CANCELADA_ADMIN: [],
};

export function transicionPermitida(desde, hacia) {
  return (TRANSICIONES[desde] ?? []).includes(hacia);
}

export function esEstadoFinal(estado) {
  return TRANSICIONES[estado]?.length === 0;
}
