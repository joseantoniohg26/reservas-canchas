// Fase 7: tiempo real con Socket.IO. Se conectan clientes reales al servidor de pruebas.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { io as conectar } from 'socket.io-client';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { crearReserva } from '../src/services/reservas.js';
import { registrarPago, confirmarPago } from '../src/services/pagos.js';
import { crearBloqueo } from '../src/services/bloqueos.js';
import { cambiarEstadoCancha } from '../src/services/canchas.js';
import { ejecutarExpiracion } from '../src/jobs/expiracion.js';

let servidor;
let duenoId;
let cancha;
const sockets = [];
const fecha = (dias) => ahora().plus({ days: dias }).toISODate();

/** Abre un socket; con `navegador` viaja su cookie de sesión (como en el navegador real). */
async function abrirSocket(navegador) {
  const cookie = navegador ? [...navegador.cookies].map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
  const socket = conectar(servidor.base, { extraHeaders: cookie ? { cookie } : {}, forceNew: true });
  sockets.push(socket);
  await new Promise((resolver) => socket.once('connect', resolver));
  await new Promise((r) => setTimeout(r, 100)); // el servidor lo une a sus salas al conectar
  return socket;
}

/** Une el socket a una grilla y espera a que el servidor lo haya registrado. */
async function mirarGrilla(socket, canchaId, dia) {
  socket.emit('grilla:unirse', { canchaId, fecha: dia });
  const sala = `cancha:${canchaId}:${dia}`;
  for (let i = 0; i < 50 && !servidor.io.of('/').adapter.rooms.get(sala)?.has(socket.id); i += 1) {
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Espera un evento (o falla a los `ms`). Con `ms` y `noDebeLlegar`, verifica que NO llegue. */
function esperar(socket, evento, { ms = 3000, noDebeLlegar = false, filtro = () => true } = {}) {
  return new Promise((resolver, rechazar) => {
    const alRecibir = (datos) => {
      if (!filtro(datos)) return;
      clearTimeout(temporizador);
      socket.off(evento, alRecibir);
      if (noDebeLlegar) rechazar(new Error(`Llegó ${evento} y no debía`));
      else resolver(datos);
    };
    const temporizador = setTimeout(() => {
      socket.off(evento, alRecibir);
      if (noDebeLlegar) resolver(null);
      else rechazar(new Error(`No llegó ${evento}`));
    }, ms);
    socket.on(evento, alRecibir);
  });
}

async function clienteNuevo(i) {
  const nav = crearNavegador(servidor.base);
  await nav.post('/registro', {
    nombres: 'Carla', apellidos: 'Prueba', celular: `98${String(i).padStart(7, '0')}`, correo: `carla${i}@ejemplo.com`,
    password: 'Cancha2026', confirmacion: 'Cancha2026',
  });
  const id = (await pool.query('SELECT id FROM usuarios WHERE correo = $1', [`carla${i}@ejemplo.com`])).rows[0].id;
  return { nav, id };
}

beforeAll(async () => {
  await reiniciarBD();
  duenoId = (await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' })).id;
  await crearAdmin({ rol: 'ENCARGADO', correo: 'encargado@ejemplo.com', celular: '900000002' });
  cancha = await crearCanchaDirecta({ nombre: 'Cancha Uno' });
  servidor = await iniciarServidor();
});

afterEach(() => {
  while (sockets.length) sockets.pop().close();
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

describe('grilla en vivo', () => {
  it('quien mira la grilla recibe el estado nuevo al instante cuando otro reserva, sin datos personales', async () => {
    const dia = fecha(3);
    const espectador = await abrirSocket();
    await mirarGrilla(espectador, cancha.id, dia);
    const llegada = esperar(espectador, 'horario:actualizado');

    const { id } = await clienteNuevo(1);
    await crearReserva({ usuarioId: id, canchaId: cancha.id, fecha: dia, inicio: 18, horas: 2, clave: randomUUID(), totalVisto: '160.00' });

    const datos = await llegada;
    expect(datos).toMatchObject({ canchaId: cancha.id, fecha: dia, motivo: 'reserva-creada', abierto: true });
    const estados = Object.fromEntries(datos.bloques.map((b) => [b.hora, b.estado]));
    expect([estados[17], estados[18], estados[19], estados[20]]).toEqual(['LIBRE', 'EN_PROCESO', 'EN_PROCESO', 'LIBRE']);
    expect(JSON.stringify(datos)).not.toMatch(/Carla|98\d{7}/);
  });

  it('quien mira OTRA fecha no recibe nada', async () => {
    const espectador = await abrirSocket();
    await mirarGrilla(espectador, cancha.id, fecha(4));
    const nada = esperar(espectador, 'horario:actualizado', { ms: 700, noDebeLlegar: true });
    const { id } = await clienteNuevo(2);
    await crearReserva({ usuarioId: id, canchaId: cancha.id, fecha: fecha(5), inicio: 10, horas: 1, clave: randomUUID(), totalVisto: '60.00' });
    await expect(nada).resolves.toBeNull();
  });

  it('un bloqueo nuevo pinta las horas de gris en vivo', async () => {
    const dia = fecha(6);
    const espectador = await abrirSocket();
    await mirarGrilla(espectador, cancha.id, dia);
    const llegada = esperar(espectador, 'horario:actualizado');
    const desde = ahora().plus({ days: 6 }).startOf('day').plus({ hours: 12 });
    await crearBloqueo({ canchaId: null, inicio: desde, fin: desde.plus({ hours: 2 }), motivo: 'Lluvia fuerte' }, duenoId);
    const datos = await llegada;
    expect(datos.bloques.find((b) => b.hora === 12)).toMatchObject({ estado: 'NO_DISPONIBLE', motivo: 'bloqueado' });
  });

  it('cerrar un día entero avisa en vivo que ese día ya no hay horas', async () => {
    const dia = ahora().plus({ days: 12 }).startOf('day');
    const espectador = await abrirSocket();
    await mirarGrilla(espectador, cancha.id, dia.toISODate());
    const llegada = esperar(espectador, 'horario:actualizado');
    await crearBloqueo({ canchaId: null, inicio: dia, fin: dia.plus({ days: 1 }), motivo: 'Mantenimiento del grass' }, duenoId);
    expect(await llegada).toMatchObject({ abierto: false, bloques: [] });
  });

  it('una expiración libera el horario en vivo y avisa solo al dueño de la reserva', async () => {
    const dia = fecha(7);
    const duena = await clienteNuevo(3);
    const otro = await clienteNuevo(4);
    const { id } = await crearReserva({ usuarioId: duena.id, canchaId: cancha.id, fecha: dia, inicio: 9, horas: 1, clave: randomUUID(), totalVisto: '60.00' });
    const espectador = await abrirSocket();
    await mirarGrilla(espectador, cancha.id, dia);
    const socketDuena = await abrirSocket(duena.nav);
    const socketOtro = await abrirSocket(otro.nav);

    const grilla = esperar(espectador, 'horario:actualizado');
    const aviso = esperar(socketDuena, 'reserva:actualizada');
    const nada = esperar(socketOtro, 'reserva:actualizada', { ms: 700, noDebeLlegar: true });
    await pool.query("UPDATE reservas SET expira_en = now() - interval '1 second' WHERE id = $1", [id]);
    await ejecutarExpiracion();

    expect((await grilla).bloques.find((b) => b.hora === 9).estado).toBe('LIBRE');
    expect(await aviso).toEqual({ reservaId: id, estado: 'EXPIRADA' });
    await expect(nada).resolves.toBeNull();
  });

  it('si desactivan la cancha, quien la mira se entera', async () => {
    const otra = await crearCanchaDirecta({ nombre: 'Cancha Dos' });
    const espectador = await abrirSocket();
    await mirarGrilla(espectador, otra.id, fecha(2));
    const llegada = esperar(espectador, 'horario:actualizado');
    await cambiarEstadoCancha(otra.id, false, duenoId);
    expect(await llegada).toMatchObject({ canchaId: otra.id, inactiva: true });
  });

  it('ignora pedidos de sala inválidos', async () => {
    const socket = await abrirSocket();
    socket.emit('grilla:unirse', { canchaId: 'admin', fecha: 'x' });
    socket.emit('grilla:unirse', { canchaId: -1, fecha: '2026-01-01' });
    await new Promise((r) => setTimeout(r, 150));
    const salas = [...servidor.io.of('/').adapter.rooms.keys()].filter((s) => servidor.io.of('/').adapter.rooms.get(s).has(socket.id));
    expect(salas).toEqual([socket.id]);
  });
});

describe('panel en vivo', () => {
  it('encargados reciben el contador de pagos al instante; visitantes y clientes no', async () => {
    const encargado = crearNavegador(servidor.base);
    await encargado.ingresar('encargado@ejemplo.com', 'Clave2026');
    const socketEncargado = await abrirSocket(encargado);
    const anonimo = await abrirSocket();
    const cliente = await clienteNuevo(5);
    const socketCliente = await abrirSocket(cliente.nav);

    const contador = esperar(socketEncargado, 'pagos:pendientes');
    const nadaAnonimo = esperar(anonimo, 'pagos:pendientes', { ms: 700, noDebeLlegar: true });
    const nadaCliente = esperar(socketCliente, 'pagos:pendientes', { ms: 700, noDebeLlegar: true });

    const { id } = await crearReserva({ usuarioId: cliente.id, canchaId: cancha.id, fecha: fecha(8), inicio: 8, horas: 1, clave: randomUUID(), totalVisto: '60.00' });
    await registrarPago(id, cliente.id, '90000001');

    expect((await contador).total).toBeGreaterThanOrEqual(1);
    await expect(nadaAnonimo).resolves.toBeNull();
    await expect(nadaCliente).resolves.toBeNull();
  });

  it('cuando el encargado confirma el pago, el cliente lo ve en vivo', async () => {
    const cliente = await clienteNuevo(6);
    const { id } = await crearReserva({ usuarioId: cliente.id, canchaId: cancha.id, fecha: fecha(8), inicio: 10, horas: 1, clave: randomUUID(), totalVisto: '60.00' });
    await registrarPago(id, cliente.id, '90000002');
    const socketCliente = await abrirSocket(cliente.nav);
    const aviso = esperar(socketCliente, 'reserva:actualizada');
    await confirmarPago(id, duenoId);
    expect(await aviso).toEqual({ reservaId: id, estado: 'CONFIRMADA' });
    // Con este dato la página se pone al día si el aviso salió mientras no tenía internet.
    expect((await cliente.nav.get(`/mis-reservas/${id}`)).html).toContain(`data-reserva-id="${id}" data-reserva-estado="CONFIRMADA"`);
  });
});

describe('páginas', () => {
  it('la grilla y el detalle cargan el cliente de Socket.IO desde nuestro propio servidor', async () => {
    const respuesta = await fetch(`${servidor.base}/socket.io/socket.io.js`);
    expect(respuesta.status).toBe(200);
    const nav = crearNavegador(servidor.base);
    const { html } = await nav.get(`/canchas/${cancha.id}?fecha=${fecha(3)}`);
    expect(html).toContain('/socket.io/socket.io.js');
    expect(html).toMatch(/\/js\/tiempo-real\.js\?v=[0-9a-f]{8}/);
    expect(html).toContain('data-reservable="si"');
  });

  it('la CSP permite el WebSocket solo hacia el mismo servidor', async () => {
    const respuesta = await fetch(`${servidor.base}/canchas`);
    const csp = respuesta.headers.get('content-security-policy');
    expect(csp).toMatch(/connect-src 'self' ws:\/\/127\.0\.0\.1:\d+/);
  });
});

it('una reserva directa en la base (sin servicios) no rompe nada: la grilla se actualiza al siguiente aviso', async () => {
  const dia = fecha(9);
  await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, fecha: dia, hora: 20, estado: 'CONFIRMADA' });
  const espectador = await abrirSocket();
  await mirarGrilla(espectador, cancha.id, dia);
  const llegada = esperar(espectador, 'horario:actualizado');
  const desde = ahora().plus({ days: 9 }).startOf('day').plus({ hours: 8 });
  await crearBloqueo({ canchaId: cancha.id, inicio: desde, fin: desde.plus({ hours: 1 }), motivo: 'Mantenimiento' }, duenoId);
  const estados = Object.fromEntries((await llegada).bloques.map((b) => [b.hora, b.estado]));
  expect([estados[8], estados[20]]).toEqual(['NO_DISPONIBLE', 'OCUPADO']);
});
