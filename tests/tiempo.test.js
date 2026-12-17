import { describe, it, expect } from 'vitest';
import { parsearFecha, momentoDeHora, diaSemana, ahora, ZONA } from '../src/config/tiempo.js';

const anio = ahora().year;

describe('parsearFecha', () => {
  it('acepta una fecha real en formato YYYY-MM-DD', () => {
    const fecha = parsearFecha(`${anio}-12-17`);
    expect(fecha.toISODate()).toBe(`${anio}-12-17`);
    expect(fecha.zoneName).toBe(ZONA);
  });

  it.each([
    [`${anio}-02-30`, 'el 30 de febrero no existe'],
    [`${anio}-02-31`, 'el 31 de febrero no existe'],
    [`${anio}-13-01`, 'no hay mes 13'],
    [`${anio}-04-31`, 'abril tiene 30 días'],
    ['17/12/2026', 'formato distinto'],
    [`${anio}-1-5`, 'sin ceros a la izquierda'],
    ['9999-01-01', 'año absurdo'],
    ['', 'vacío'],
    [undefined, 'sin valor'],
  ])('rechaza %s (%s)', (texto) => {
    expect(parsearFecha(texto)).toBeNull();
  });
});

describe('momentoDeHora', () => {
  it('las 18:00 de Lima son las 23:00 UTC', () => {
    const momento = momentoDeHora(`${anio}-12-17`, 18);
    expect(momento.toUTC().hour).toBe(23);
  });

  it('acepta 24 como cierre (medianoche del día siguiente)', () => {
    const momento = momentoDeHora(`${anio}-12-17`, 24);
    expect(momento.toISODate()).toBe(`${anio}-12-18`);
    expect(momento.hour).toBe(0);
  });

  it('rechaza horas fuera de 0–24 o con decimales', () => {
    expect(momentoDeHora(`${anio}-12-17`, 25)).toBeNull();
    expect(momentoDeHora(`${anio}-12-17`, -1)).toBeNull();
    expect(momentoDeHora(`${anio}-12-17`, 18.5)).toBeNull();
  });
});

describe('diaSemana', () => {
  it('devuelve 1 para lunes y 7 para domingo', () => {
    // Se buscan un lunes y un domingo del año en curso para no depender de la fecha de hoy.
    const lunes = ahora().startOf('week');
    expect(diaSemana(lunes.toISODate())).toBe(1);
    expect(diaSemana(lunes.plus({ days: 6 }).toISODate())).toBe(7);
  });
});
