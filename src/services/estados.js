// Estados de una reserva (sección 7 de la especificación).

// Estados que ocupan el horario: los mismos que usa la restricción EXCLUDE de la base.
export const ESTADOS_ACTIVOS = ['PENDIENTE_PAGO', 'EN_VERIFICACION', 'CONFIRMADA'];

export const NOMBRES_ESTADO = {
  PENDIENTE_PAGO: 'Pendiente de pago',
  EN_VERIFICACION: 'En verificación',
  CONFIRMADA: 'Confirmada',
  EXPIRADA: 'Expirada',
  RECHAZADA: 'Rechazada',
  COMPLETADA: 'Completada',
  NO_ASISTIO: 'No asistió',
  CANCELADA_CLIENTE: 'Cancelada por el cliente',
  CANCELADA_ADMIN: 'Cancelada por el complejo',
};
