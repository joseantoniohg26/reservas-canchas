// Avisos internos de "algo cambió en la disponibilidad".
// Los servicios los emiten DESPUÉS de confirmar la transacción. En la Fase 7, Socket.IO
// los escucha y los reenvía a los navegadores que miran esa cancha y fecha.
import { EventEmitter } from 'node:events';

export const eventos = new EventEmitter();

/**
 * @param {object} cambio
 * @param {number|null} cambio.canchaId  null = afecta a todas las canchas
 * @param {Date|null} cambio.inicio      inicio del rango afectado (null = todo)
 * @param {Date|null} cambio.fin         fin del rango afectado (null = todo)
 * @param {string} cambio.motivo         por ejemplo 'bloqueo-creado'
 */
export function avisarCambioHorario({ canchaId = null, inicio = null, fin = null, motivo }) {
  eventos.emit('horario:actualizado', { canchaId, inicio, fin, motivo });
}
