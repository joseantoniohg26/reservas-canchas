// Horas de 12, como se dicen en Perú. "~" es el espacio que no se parte entre líneas.
import { describe, it, expect } from 'vitest';
import { hora12, horaCorta, laHora, tramo, solesCorto, resumenHorario } from '../src/config/formato.js';

const conEspacios = (texto) => texto.replaceAll('\u00a0', '~');
const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const semana = (cambios = {}) => DIAS.map((_, i) => ({ dia_semana: i + 1, abierto: true, apertura: 8, cierre: 23, ...cambios[i + 1] }));

describe('formato de las horas para el cliente', () => {
  it.each([[0, '12:00~a.~m.'], [8, '8:00~a.~m.'], [12, '12:00~p.~m.'], [20, '8:00~p.~m.'], [24, '12:00~a.~m.']])('hora12(%i)', (n, texto) => {
    expect(conEspacios(hora12(n))).toBe(texto);
  });

  it('dice "la 1", "las 8" y "la medianoche"', () => {
    expect([13, 20, 24].map((n) => conEspacios(laHora(n)))).toEqual(['la 1~p.~m.', 'las 8~p.~m.', 'la medianoche']);
    expect(horaCorta(24)).toBe('medianoche');
  });

  it('un tramo repite a. m. o p. m. solo cuando cambia', () => {
    expect(conEspacios(tramo(20, 21))).toBe('8:00 a 9:00~p.~m.');
    expect(conEspacios(tramo(11, 12))).toBe('11:00~a.~m. a 12:00~p.~m.');
  });

  it('los precios por hora van sin céntimos en cero', () => {
    expect(['60.00', '62.50'].map((m) => conEspacios(solesCorto(m)))).toEqual(['S/~60', 'S/~62.50']);
  });

  it('junta los días seguidos con el mismo horario', () => {
    expect(resumenHorario(semana(), DIAS).map(conEspacios)).toEqual(['Todos los días de 8~a.~m. a 11~p.~m.']);
    expect(resumenHorario(semana({ 7: { abierto: false } }), DIAS).map(conEspacios))
      .toEqual(['Lunes a sábado de 8~a.~m. a 11~p.~m.', 'Domingo cerrado']);
    expect(resumenHorario(semana({ 3: { cierre: 24 } }), DIAS).map(conEspacios)[0]).toBe('Lunes y martes de 8~a.~m. a 11~p.~m.');
  });
});
