// Fase 4 vista desde el navegador: lista de canchas, grilla y API JSON.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { crearBloqueo, eliminarBloqueo } from '../src/services/bloqueos.js';

let servidor;
let visitante;
let activa;
let inactiva;
const dentroDe3 = ahora().plus({ days: 3 });
const fecha = dentroDe3.toISODate();

beforeAll(async () => {
  await reiniciarBD();
  const admin = await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' });
  activa = await crearCanchaDirecta({ nombre: 'Cancha Uno' });
  inactiva = await crearCanchaDirecta({ nombre: 'Cancha Cerrada' });
  await pool.query('UPDATE canchas SET activa = false WHERE id = $1', [inactiva.id]);
  await crearReservaDirecta({ canchaId: activa.id, creadoPor: admin.id, fecha, hora: 18, horas: 2, estado: 'PENDIENTE_PAGO' });
  await crearReservaDirecta({ canchaId: activa.id, creadoPor: admin.id, fecha, hora: 21, estado: 'CONFIRMADA' });
  servidor = await iniciarServidor();
  visitante = crearNavegador(servidor.base);
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

describe('lista de canchas', () => {
  it('muestra solo las canchas activas, con sus precios', async () => {
    const { estado, html } = await visitante.get('/canchas');
    expect(estado).toBe(200);
    expect(html).toContain('Cancha Uno');
    expect(html).toContain('S/\u00a060<');
    expect(html).not.toContain('Cancha Cerrada');
  });
});

describe('portada', () => {
  it('muestra las horas de hoy de la primera cancha, sin pasar por la lista', async () => {
    const { estado, html } = await visitante.get('/');
    expect(estado).toBe(200);
    expect(html).toContain(`data-cancha="${activa.id}" data-fecha="${ahora().toISODate()}"`);
    expect(html).not.toContain('Cancha Cerrada');
  });
});

describe('grilla de una cancha', () => {
  it('muestra cada hora con su estado, sin datos de quien reservó', async () => {
    const { estado, html } = await visitante.get(`/canchas/${activa.id}?fecha=${fecha}`);
    expect(estado).toBe(200);
    expect(html).toMatch(/data-hora="18" data-estado="EN_PROCESO"/);
    expect(html).toMatch(/data-hora="19" data-estado="EN_PROCESO"/);
    expect(html).toMatch(/data-hora="20" data-estado="LIBRE"/);
    expect(html).toMatch(/data-hora="21" data-estado="OCUPADO"/);
    expect(html).not.toContain('Cliente Prueba');
    expect(html).not.toContain('987000111');
  });

  it('una cancha inactiva o un id inválido responde 404', async () => {
    expect((await visitante.get(`/canchas/${inactiva.id}`)).estado).toBe(404);
    expect((await visitante.get('/canchas/abc')).estado).toBe(404);
  });

  it.each([
    ['fuera de la ventana', ahora().plus({ days: 40 }).toISODate()],
    ['en el pasado', ahora().minus({ days: 1 }).toISODate()],
    ['imposible', '2026-02-30'],
  ])('una fecha %s redirige a hoy con un aviso', async (_, mala) => {
    const nav = crearNavegador(servidor.base);
    const respuesta = await nav.get(`/canchas/${activa.id}?fecha=${mala}`);
    expect(respuesta.estado).toBe(302);
    expect(respuesta.ubicacion).toBe(`/canchas/${activa.id}?fecha=${ahora().toISODate()}`);
    expect((await nav.get(respuesta.ubicacion)).html).toContain('Puedes ver y reservar desde hoy');
  });

  it('un día cerrado lo indica', async () => {
    await pool.query('UPDATE horarios_atencion SET abierto = false WHERE dia_semana = $1', [dentroDe3.weekday]);
    const { html } = await visitante.get(`/canchas/${activa.id}?fecha=${fecha}`);
    expect(html).toContain('no atendemos');
    await pool.query('UPDATE horarios_atencion SET abierto = true WHERE dia_semana = $1', [dentroDe3.weekday]);
  });

  it('un feriado no muestra horas, solo el motivo; las demás fechas siguen igual', async () => {
    const dia = ahora().plus({ days: 5 }).startOf('day');
    const { id: duenoId } = (await pool.query("SELECT id FROM usuarios WHERE rol = 'DUENO'")).rows[0];
    const { id } = await crearBloqueo({ canchaId: null, inicio: dia, fin: dia.plus({ days: 1 }), motivo: 'Feriado <b>nacional</b>' }, duenoId);
    const { html } = await visitante.get(`/canchas/${activa.id}?fecha=${dia.toISODate()}`);
    expect(html).toContain(': cerrado</p>');
    expect(html).toContain('Feriado &lt;b&gt;nacional&lt;/b&gt;');
    expect(html).not.toContain('data-hora=');
    expect((await visitante.get(`/canchas/${activa.id}?fecha=${dia.plus({ days: 1 }).toISODate()}`)).html).toContain('data-hora="8"');
    await eliminarBloqueo(id, duenoId);
    expect((await visitante.get(`/canchas/${activa.id}?fecha=${dia.toISODate()}`)).html).toContain('data-hora="8"');
  });
});

describe('API de disponibilidad', () => {
  it('devuelve los bloques en JSON sin datos personales', async () => {
    const respuesta = await fetch(`${servidor.base}/api/canchas/${activa.id}/disponibilidad?fecha=${fecha}`);
    expect(respuesta.status).toBe(200);
    const cuerpo = await respuesta.json();
    expect(cuerpo).toMatchObject({ canchaId: activa.id, fecha, abierto: true });
    expect(cuerpo.bloques.find((b) => b.hora === 21).estado).toBe('OCUPADO');
    expect(Object.keys(cuerpo.bloques[0]).sort()).toEqual(['estado', 'fin', 'hora', 'inicio', 'motivo', 'nocturna', 'precio']);
    expect(JSON.stringify(cuerpo)).not.toContain('Cliente Prueba');
  });

  it('400 para una fecha fuera de rango y 404 para una cancha inactiva', async () => {
    expect((await fetch(`${servidor.base}/api/canchas/${activa.id}/disponibilidad?fecha=2020-01-01`)).status).toBe(400);
    expect((await fetch(`${servidor.base}/api/canchas/${inactiva.id}/disponibilidad`)).status).toBe(404);
  });
});
