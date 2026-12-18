import { describe, it, expect } from 'vitest';
import { calcularPrecio } from '../src/services/precios.js';
import { transicionPermitida, esEstadoFinal } from '../src/services/transiciones.js';

const cancha = { precio_dia: '60.00', precio_noche: '80.00' };
const config = { hora_nocturna: 18, exige_adelanto: true, porcentaje_adelanto: 50 };

describe('calcularPrecio', () => {
  it('suma cada hora con su tarifa: 17:00 (día) + 18:00 (noche)', () => {
    const p = calcularPrecio(cancha, 17, 2, config);
    expect(p.detalle).toEqual([
      { hora: 17, nocturna: false, precio: '60.00' },
      { hora: 18, nocturna: true, precio: '80.00' },
    ]);
    expect(p).toMatchObject({ total: '140.00', adelanto: '70.00', resto: '70.00' });
  });

  it('redondea el adelanto al céntimo: 33 % de 140.00 = 46.20', () => {
    expect(calcularPrecio(cancha, 17, 2, { ...config, porcentaje_adelanto: 33 }).adelanto).toBe('46.20');
  });

  it('redondea 0.5 céntimos hacia arriba: 25 % de 60.50 = 15.13', () => {
    expect(calcularPrecio({ precio_dia: '60.50', precio_noche: '60.50' }, 10, 1, { ...config, porcentaje_adelanto: 25 }).adelanto).toBe('15.13');
  });

  it('sin adelanto exigido: adelanto 0 y todo se paga en el local', () => {
    expect(calcularPrecio(cancha, 10, 3, { ...config, exige_adelanto: false })).toMatchObject({ total: '180.00', adelanto: '0.00', resto: '180.00' });
  });
});

describe('transiciones de estado (sección 7)', () => {
  it.each([
    ['PENDIENTE_PAGO', 'EN_VERIFICACION'],
    ['PENDIENTE_PAGO', 'EXPIRADA'],
    ['EN_VERIFICACION', 'CONFIRMADA'],
    ['EN_VERIFICACION', 'RECHAZADA'],
    ['CONFIRMADA', 'COMPLETADA'],
    ['CONFIRMADA', 'NO_ASISTIO'],
    ['CONFIRMADA', 'CANCELADA_CLIENTE'],
    ['CONFIRMADA', 'CANCELADA_ADMIN'],
  ])('permite %s → %s', (desde, hacia) => {
    expect(transicionPermitida(desde, hacia)).toBe(true);
  });

  it.each([
    ['EXPIRADA', 'CONFIRMADA'],
    ['PENDIENTE_PAGO', 'CONFIRMADA'],
    ['EN_VERIFICACION', 'CANCELADA_CLIENTE'],
    ['COMPLETADA', 'CANCELADA_ADMIN'],
    ['CANCELADA_CLIENTE', 'CONFIRMADA'],
    ['RECHAZADA', 'EN_VERIFICACION'],
  ])('rechaza %s → %s', (desde, hacia) => {
    expect(transicionPermitida(desde, hacia)).toBe(false);
  });

  it('los estados finales no tienen salida', () => {
    for (const estado of ['EXPIRADA', 'RECHAZADA', 'COMPLETADA', 'NO_ASISTIO', 'CANCELADA_CLIENTE', 'CANCELADA_ADMIN']) {
      expect(esEstadoFinal(estado)).toBe(true);
    }
  });
});
