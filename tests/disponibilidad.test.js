// Reglas de la sección 5, probadas con la función pura (sin base de datos).
import { describe, it, expect } from 'vitest';
import { DateTime } from 'luxon';
import { ZONA } from '../src/config/tiempo.js';
import { calcularBloques, fechaDentroDeVentana } from '../src/services/disponibilidad.js';

const enLima = (texto) => DateTime.fromISO(texto, { zone: ZONA });
const dia = enLima('2030-03-04'); // un lunes
const cancha = { precio_dia: '60.00', precio_noche: '80.00' };
const abierto = { abierto: true, apertura: 8, cierre: 23 };

function calcular({ horario = abierto, bloqueos = [], reservas = [], ahora = enLima('2030-03-01T10:00') } = {}) {
  return calcularBloques({ dia, horario, bloqueos, reservas, cancha, horaNocturna: 18, ahora });
}
const porHora = (resultado) => Object.fromEntries(resultado.bloques.map((b) => [b.hora, b]));

describe('calcularBloques', () => {
  it('un día cerrado no tiene bloques', () => {
    expect(calcular({ horario: { abierto: false, apertura: 8, cierre: 23 } })).toEqual({ abierto: false, bloques: [] });
  });

  it('genera un bloque por hora entre apertura y cierre, todos libres en un día futuro', () => {
    const { bloques } = calcular();
    expect(bloques.map((b) => b.hora)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
    expect(bloques.every((b) => b.estado === 'LIBRE')).toBe(true);
  });

  it('las horas se calculan en Lima: el bloque de las 18:00 empieza a las 23:00 UTC', () => {
    const b18 = porHora(calcular())[18];
    expect(b18.inicio).toBe('2030-03-04T18:00:00.000-05:00');
    expect(DateTime.fromISO(b18.inicio).toUTC().hour).toBe(23);
  });

  it('hoy a las 15:20: hasta las 15:00 no disponible; las 16:00 ya se puede (faltan 40 min)', () => {
    const h = porHora(calcular({ ahora: enLima('2030-03-04T15:20') }));
    expect(h[15]).toMatchObject({ estado: 'NO_DISPONIBLE', motivo: 'pasado' });
    expect(h[16].estado).toBe('LIBRE');
  });

  it('hoy a las 15:40: las 16:00 ya no se puede (faltan solo 20 min)', () => {
    const h = porHora(calcular({ ahora: enLima('2030-03-04T15:40') }));
    expect(h[16]).toMatchObject({ estado: 'NO_DISPONIBLE', motivo: 'pasado' });
    expect(h[17].estado).toBe('LIBRE');
  });

  it('pendiente de pago o en verificación = en proceso; confirmada = ocupado', () => {
    const h = porHora(calcular({
      reservas: [
        { inicio: enLima('2030-03-04T18:00').toJSDate(), fin: enLima('2030-03-04T20:00').toJSDate(), estado: 'PENDIENTE_PAGO' },
        { inicio: enLima('2030-03-04T20:00').toJSDate(), fin: enLima('2030-03-04T21:00').toJSDate(), estado: 'EN_VERIFICACION' },
        { inicio: enLima('2030-03-04T21:00').toJSDate(), fin: enLima('2030-03-04T22:00').toJSDate(), estado: 'CONFIRMADA' },
      ],
    }));
    expect([h[17].estado, h[18].estado, h[19].estado, h[20].estado, h[21].estado, h[22].estado])
      .toEqual(['LIBRE', 'EN_PROCESO', 'EN_PROCESO', 'EN_PROCESO', 'OCUPADO', 'LIBRE']);
  });

  it('un bloqueo deja esas horas como no disponibles', () => {
    const h = porHora(calcular({ bloqueos: [{ inicio: enLima('2030-03-04T12:00').toJSDate(), fin: enLima('2030-03-04T14:00').toJSDate() }] }));
    expect(h[11].estado).toBe('LIBRE');
    expect(h[12]).toMatchObject({ estado: 'NO_DISPONIBLE', motivo: 'bloqueado' });
    expect(h[13]).toMatchObject({ estado: 'NO_DISPONIBLE', motivo: 'bloqueado' });
    expect(h[14].estado).toBe('LIBRE');
  });

  it('un bloqueo de varios días también cubre este día', () => {
    const { bloques } = calcular({ bloqueos: [{ inicio: enLima('2030-03-03T00:00').toJSDate(), fin: enLima('2030-03-06T00:00').toJSDate() }] });
    expect(bloques).toEqual([]);
  });

  const cierre = (desde, hasta, motivo, cancha_id = null) => ({ inicio: enLima(desde).toJSDate(), fin: enLima(hasta).toJSDate(), motivo, cancha_id });

  it('si los bloqueos cubren todo el día, queda cerrado, sin horas y con el motivo', () => {
    expect(calcular({ bloqueos: [cierre('2030-03-04T00:00', '2030-03-05T00:00', 'Feriado')] }))
      .toEqual({ abierto: false, bloques: [], cierre: { motivo: 'Feriado', soloEstaCancha: false } });
  });

  it('dos bloqueos seguidos también cierran el día; si uno es de esta cancha, lo dice', () => {
    const { cierre: c } = calcular({ bloqueos: [
      cierre('2030-03-04T00:00', '2030-03-04T12:00', 'Lluvia fuerte'), cierre('2030-03-04T12:00', '2030-03-05T00:00', 'Pintado', 7),
    ] });
    expect(c).toEqual({ motivo: 'Lluvia fuerte · Pintado', soloEstaCancha: true });
  });

  it('si queda una hora sin bloquear, el día sigue abierto', () => {
    const { abierto: sigue, bloques } = calcular({ bloqueos: [cierre('2030-03-04T00:00', '2030-03-04T22:00', 'Torneo')] });
    expect(sigue).toBe(true);
    expect(bloques.filter((b) => b.estado === 'LIBRE').map((b) => b.hora)).toEqual([22]);
  });

  it('hoy, cerrar lo que queda del día lo deja cerrado; si ya pasaron todas las horas, no', () => {
    const bloqueos = [cierre('2030-03-04T15:00', '2030-03-05T00:00', 'Lluvia fuerte')];
    expect(calcular({ bloqueos, ahora: enLima('2030-03-04T15:20') }).cierre.motivo).toBe('Lluvia fuerte');
    expect(calcular({ bloqueos, ahora: enLima('2030-03-04T22:45') }).abierto).toBe(true);
  });

  it('cierre a las 24: el último bloque es 23:00–24:00', () => {
    const { bloques } = calcular({ horario: { abierto: true, apertura: 20, cierre: 24 } });
    const ultimo = bloques.at(-1);
    expect(ultimo.hora).toBe(23);
    expect(ultimo.fin).toBe('2030-03-05T00:00:00.000-05:00');
  });

  it('tarifa nocturna desde la hora configurada (la hora que EMPIEZA a las 18 ya es nocturna)', () => {
    const h = porHora(calcular());
    expect(h[17]).toMatchObject({ precio: '60.00', nocturna: false });
    expect(h[18]).toMatchObject({ precio: '80.00', nocturna: true });
  });
});

describe('fechaDentroDeVentana (ventana de 14 días)', () => {
  const ahora = enLima('2030-03-04T10:00');
  it.each([
    ['2030-03-04', true, 'hoy'],
    ['2030-03-18', true, 'hoy + 14'],
    ['2030-03-19', false, 'hoy + 15'],
    ['2030-03-03', false, 'ayer'],
    ['2030-02-30', false, 'fecha imposible'],
    ['04/03/2030', false, 'otro formato'],
  ])('%s → %s (%s)', (texto, esperado) => {
    expect(fechaDentroDeVentana(texto, 14, ahora) !== null).toBe(esperado);
  });
});
