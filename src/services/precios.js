// Precio de una reserva, calculado SIEMPRE en el servidor (el navegador nunca manda el precio).
// Se trabaja en céntimos enteros para no tener errores de redondeo de float.
import { aCentimos, deCentimos } from '../validators/negocio.js';

/**
 * @param {object} cancha            { precio_dia, precio_noche } como texto "60.00"
 * @param {number} horaInicio        hora en punto de inicio (Lima)
 * @param {number} horas             1 a 3
 * @param {object} config            { hora_nocturna, exige_adelanto, porcentaje_adelanto }
 * @returns {{ detalle: Array, total: string, adelanto: string, totalCentimos: number }}
 */
export function calcularPrecio(cancha, horaInicio, horas, config) {
  const detalle = [];
  let totalCentimos = 0;
  for (let hora = horaInicio; hora < horaInicio + horas; hora += 1) {
    const nocturna = hora >= config.hora_nocturna;
    const centimos = aCentimos(nocturna ? cancha.precio_noche : cancha.precio_dia);
    totalCentimos += centimos;
    detalle.push({ hora, nocturna, precio: deCentimos(centimos) });
  }
  // Adelanto = total × porcentaje, redondeado a 2 decimales (al céntimo más cercano).
  const adelantoCentimos = config.exige_adelanto
    ? Math.round((totalCentimos * config.porcentaje_adelanto) / 100)
    : 0;
  return {
    detalle,
    totalCentimos,
    total: deCentimos(totalCentimos),
    adelanto: deCentimos(adelantoCentimos),
    resto: deCentimos(totalCentimos - adelantoCentimos), // lo que se paga en el local
  };
}
