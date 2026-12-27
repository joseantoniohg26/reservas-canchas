// Fase 8: panel del día, reserva manual, devoluciones, usuarios, reportes y bitácora.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta, crearClienteDirecto } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { cambiarEstadoAdmin, cambiarRolAdmin } from '../src/services/gestion-usuarios.js';
import { eventos } from '../src/services/eventos.js';

let servidor;
let dueno;
let encargado;
let duenoId;
let cancha;
let n = 0;
const avisos = [];
eventos.on('reserva:actualizada', (a) => avisos.push(a));

const fecha = (dias = 3) => ahora().plus({ days: dias }).toISODate();
const fila = async (id) => (await pool.query('SELECT * FROM reservas WHERE id = $1', [id])).rows[0];
const ultimoAviso = async (nav, ruta = '/admin') => (await nav.get(ruta)).html.match(/<p class="aviso" role="status">([^<]+)</)?.[1];
const accion = (nav, ruta, campos = {}) => nav.post(ruta, campos, { desde: '/admin' });

/** Reserva directa que ya empezó hace `minutos` (para probar Completada / No asistió). */
async function reservaQueEmpezo(minutos, extra = {}) {
  n += 1;
  const cliente = await crearClienteDirecto(100 + n);
  const inicio = ahora().minus({ minutes: minutos }).startOf('minute');
  const { rows } = await pool.query(
    `INSERT INTO reservas (cancha_id, cliente_id, cliente_nombre, cliente_celular, rango, horas, precio_total, monto_adelanto,
                           estado, metodo_pago, clave_idempotencia, creado_por)
     VALUES ($1, $2, 'Cliente Hoy', '987111222', tstzrange($3::timestamptz, $4::timestamptz, '[)'), 1, 60, 30,
             'CONFIRMADA', 'YAPE', gen_random_uuid(), $2) RETURNING id`,
    // Cada una en su propia cancha: varias "reservas en curso" se cruzarían y la restricción EXCLUDE las rechazaría.
    [extra.canchaId ?? (await crearCanchaDirecta({ nombre: `Cancha Prueba ${n}` })).id, cliente.id, inicio.toISO(), inicio.plus({ hours: 1 }).toISO()],
  );
  return { id: rows[0].id, clienteId: cliente.id };
}

beforeAll(async () => {
  await reiniciarBD();
  duenoId = (await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' })).id;
  await crearAdmin({ rol: 'ENCARGADO', correo: 'encargado@ejemplo.com', celular: '900000002' });
  cancha = await crearCanchaDirecta({ nombre: 'Cancha Uno', dia: '60.00', noche: '80.00' });
  servidor = await iniciarServidor();
  dueno = crearNavegador(servidor.base);
  encargado = crearNavegador(servidor.base);
  await dueno.ingresar('dueno@ejemplo.com', 'Clave2026');
  await encargado.ingresar('encargado@ejemplo.com', 'Clave2026');
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

describe('reservas del día', () => {
  it('el encargado ve las reservas del día con los datos del cliente; un cliente no entra', async () => {
    const { id } = await reservaQueEmpezo(30);
    const { html } = await encargado.get(`/admin/hoy?fecha=${ahora().minus({ minutes: 30 }).toISODate()}`);
    expect(html).toContain('Cliente Hoy');
    expect(html).toContain(`#${id}`);
    // El inicio del panel la cuenta y la muestra entre las que siguen.
    const inicio = (await encargado.get('/admin')).html;
    expect(inicio).toMatch(/tablero__numero">1<\/b>\s*<strong>reserva para hoy/);
    expect(inicio).toContain('Cliente Hoy, Cancha Prueba');
    const cliente = crearNavegador(servidor.base);
    await cliente.post('/registro', { nombres: 'Ana', apellidos: 'Cliente', celular: '981234567', correo: 'ana@ejemplo.com', password: 'Cancha2026', confirmacion: 'Cancha2026' });
    expect((await cliente.get('/admin/hoy')).estado).toBe(403);
  });

  it('"Completada" solo desde la hora de inicio', async () => {
    const futura = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, fecha: fecha(2), hora: 10 });
    await accion(encargado, `/admin/reservas/${futura}/completar`);
    expect(await ultimoAviso(encargado)).toMatch(/desde la hora de inicio/);
    expect((await fila(futura)).estado).toBe('CONFIRMADA');

    const { id } = await reservaQueEmpezo(5);
    await accion(encargado, `/admin/reservas/${id}/completar`);
    expect((await fila(id)).estado).toBe('COMPLETADA');
  });

  it('"No asistió" solo desde inicio + 15 min; 2 inasistencias suspenden la cuenta', async () => {
    const temprano = await reservaQueEmpezo(10);
    await accion(encargado, `/admin/reservas/${temprano.id}/no-asistio`);
    expect(await ultimoAviso(encargado)).toMatch(/15 minutos/);
    expect((await fila(temprano.id)).estado).toBe('CONFIRMADA');

    const primera = await reservaQueEmpezo(20);
    await accion(encargado, `/admin/reservas/${primera.id}/no-asistio`);
    expect((await fila(primera.id))).toMatchObject({ estado: 'NO_ASISTIO', devolucion: 'NO_APLICA' });
    let usuario = (await pool.query('SELECT estado, inasistencias FROM usuarios WHERE id = $1', [primera.clienteId])).rows[0];
    expect(usuario).toEqual({ estado: 'ACTIVO', inasistencias: 1 });

    const segunda = await reservaQueEmpezo(40);
    await pool.query('UPDATE reservas SET cliente_id = $1 WHERE id = $2', [primera.clienteId, segunda.id]);
    await accion(encargado, `/admin/reservas/${segunda.id}/no-asistio`);
    expect(await ultimoAviso(encargado)).toMatch(/cuenta quedó suspendida/);
    usuario = (await pool.query('SELECT estado, inasistencias FROM usuarios WHERE id = $1', [primera.clienteId])).rows[0];
    expect(usuario).toEqual({ estado: 'SUSPENDIDO', inasistencias: 2 });
  });

  it('cancelar exige motivo; si hubo pago, deja la devolución pendiente y avisa al cliente', async () => {
    const { id, clienteId } = await reservaQueEmpezo(-180); // empieza dentro de 3 h
    await accion(encargado, `/admin/reservas/${id}/cancelar`, { motivo: 'no' });
    expect((await fila(id)).estado).toBe('CONFIRMADA');

    await accion(encargado, `/admin/reservas/${id}/cancelar`, { motivo: 'Corte de luz en el complejo' });
    expect(await fila(id)).toMatchObject({ estado: 'CANCELADA_ADMIN', devolucion: 'PENDIENTE', motivo: 'Corte de luz en el complejo' });
    expect(avisos).toContainEqual({ reservaId: id, clienteId, estado: 'CANCELADA_ADMIN' });
  });

  it('una reserva pendiente de pago cancelada por el complejo no genera devolución', async () => {
    const id = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, fecha: fecha(2), hora: 12, estado: 'PENDIENTE_PAGO', adelanto: '30.00' });
    await accion(encargado, `/admin/reservas/${id}/cancelar`, { motivo: 'Cliente pidió anular por teléfono' });
    expect(await fila(id)).toMatchObject({ estado: 'CANCELADA_ADMIN', devolucion: 'NO_APLICA' });
  });
});

describe('devoluciones', () => {
  it('lista las pendientes y permite marcarlas como devueltas (una sola vez)', async () => {
    const { id } = await reservaQueEmpezo(-300);
    await accion(dueno, `/admin/reservas/${id}/cancelar`, { motivo: 'Lluvia intensa' });
    expect((await encargado.get('/admin/devoluciones')).html).toContain('Devolver S/ 30.00');
    await accion(encargado, `/admin/devoluciones/${id}`);
    expect((await fila(id)).devolucion).toBe('DEVUELTA');
    expect((await pool.query("SELECT 1 FROM bitacora WHERE accion = 'MARCAR_DEVOLUCION' AND entidad_id = $1", [id])).rows).toHaveLength(1);
    expect((await accion(encargado, `/admin/devoluciones/${id}`)).estado).toBe(404);
  });
});

describe('reserva manual', () => {
  const manual = (extra = {}) => ({
    nombre: '  rosa  ', celular: '987654320', cancha: String(cancha.id), fecha: fecha(5), inicio: '19', horas: '2',
    metodo_pago: 'EFECTIVO', numero_operacion: '', clave: crypto.randomUUID(), ...extra,
  });

  it('en efectivo queda CONFIRMADA, sin cuenta y sin adelanto', async () => {
    const respuesta = await encargado.post('/admin/reservas', manual({ nombre: 'rosa quispe' }), { desde: '/admin/reservas/nueva' });
    expect(respuesta.ubicacion).toBe(`/admin/hoy?fecha=${fecha(5)}`);
    const { rows } = await pool.query("SELECT * FROM reservas WHERE cliente_nombre = 'Rosa Quispe'");
    expect(rows[0]).toMatchObject({ estado: 'CONFIRMADA', cliente_id: null, monto_adelanto: '0.00', precio_total: '160.00', metodo_pago: 'EFECTIVO' });
  });

  it('tiene la misma protección contra cruce', async () => {
    const respuesta = await encargado.post('/admin/reservas', manual({ nombre: 'otro cliente', inicio: '20', horas: '1' }), { desde: '/admin/reservas/nueva' });
    expect(respuesta.estado).toBe(409);
    expect(respuesta.html).toContain('Esa hora se acaba de ocupar');
  });

  it('con Yape exige número de operación y guarda el adelanto', async () => {
    const sinNumero = await encargado.post('/admin/reservas', manual({ nombre: 'luis yape', inicio: '9', horas: '1', metodo_pago: 'YAPE' }), { desde: '/admin/reservas/nueva' });
    expect(sinNumero.estado).toBe(422);
    expect(sinNumero.html).toContain('número de operación');
    await encargado.post('/admin/reservas', manual({ nombre: 'luis yape', inicio: '9', horas: '1', metodo_pago: 'YAPE', numero_operacion: '66667777' }), { desde: '/admin/reservas/nueva' });
    const { rows } = await pool.query("SELECT monto_adelanto, numero_operacion FROM reservas WHERE cliente_nombre = 'Luis Yape'");
    expect(rows[0]).toEqual({ monto_adelanto: '30.00', numero_operacion: '66667777' });
  });

  it('el mismo formulario enviado dos veces registra una sola reserva', async () => {
    const formulario = manual({ nombre: 'doble clic', inicio: '11', horas: '1' });
    await encargado.post('/admin/reservas', formulario, { desde: '/admin/reservas/nueva' });
    await encargado.post('/admin/reservas', formulario, { desde: '/admin' });
    expect((await pool.query("SELECT count(*)::int AS total FROM reservas WHERE cliente_nombre = 'Doble Clic'")).rows[0].total).toBe(1);
  });
});

describe('usuarios', () => {
  it('el encargado suspende y reactiva clientes, y les genera una contraseña temporal que obliga a cambiarla', async () => {
    const cliente = crearNavegador(servidor.base);
    await cliente.post('/registro', { nombres: 'Pedro', apellidos: 'Olvidadizo', celular: '981111111', correo: 'pedro@ejemplo.com', password: 'Cancha2026', confirmacion: 'Cancha2026' });
    const { id } = (await pool.query("SELECT id FROM usuarios WHERE correo = 'pedro@ejemplo.com'")).rows[0];

    await accion(encargado, `/admin/usuarios/${id}/suspender`);
    expect((await pool.query('SELECT estado FROM usuarios WHERE id = $1', [id])).rows[0].estado).toBe('SUSPENDIDO');
    await accion(encargado, `/admin/usuarios/${id}/reactivar`);
    expect((await pool.query('SELECT estado FROM usuarios WHERE id = $1', [id])).rows[0].estado).toBe('ACTIVO');

    const pagina = await accion(encargado, `/admin/usuarios/${id}/password`);
    const temporal = pagina.html.match(/<p class="temporal">([^<]+)<\/p>/)[1];
    expect(temporal).toMatch(/^[A-Z][a-z]+-\d{4}-[a-z]+$/);
    const login = await crearNavegador(servidor.base).ingresar('pedro@ejemplo.com', temporal);
    expect(login.ubicacion).toBe('/cambiar-password');
    // La temporal nunca queda escrita en la bitácora.
    expect(JSON.stringify((await pool.query('SELECT detalle FROM bitacora')).rows)).not.toContain(temporal);
  });

  it('el encargado no puede tocar cuentas administrativas ni crear usuarios', async () => {
    await accion(encargado, `/admin/usuarios/${duenoId}/password`);
    expect(await ultimoAviso(encargado, '/admin/usuarios')).toMatch(/Solo un Dueño/);
    expect((await accion(encargado, `/admin/usuarios/${duenoId}/estado`, { accion: 'desactivar' })).estado).toBe(403);
    const crear = await encargado.post('/admin/usuarios', { nombres: 'Intruso', apellidos: 'Nuevo', celular: '981999999', correo: 'x@ejemplo.com', rol: 'DUENO' }, { desde: '/admin' });
    expect(crear.estado).toBe(403);
  });

  it('el dueño crea un encargado con contraseña temporal; al ingresar debe cambiarla', async () => {
    const pagina = await dueno.post('/admin/usuarios', { nombres: 'nuevo', apellidos: 'encargado', celular: '981222333', correo: 'nuevo@ejemplo.com', rol: 'ENCARGADO' }, { desde: '/admin/usuarios' });
    expect(pagina.estado).toBe(200);
    const temporal = pagina.html.match(/<p class="temporal">([^<]+)<\/p>/)[1];
    const login = await crearNavegador(servidor.base).ingresar('nuevo@ejemplo.com', temporal);
    expect(login.ubicacion).toBe('/cambiar-password');
    expect((await pool.query("SELECT rol, debe_cambiar_password FROM usuarios WHERE correo = 'nuevo@ejemplo.com'")).rows[0])
      .toEqual({ rol: 'ENCARGADO', debe_cambiar_password: true });
  });

  it('nadie puede desactivarse a sí mismo', async () => {
    await accion(dueno, `/admin/usuarios/${duenoId}/estado`, { accion: 'desactivar' });
    expect(await ultimoAviso(dueno, '/admin/usuarios')).toMatch(/tu propia cuenta/);
  });

  it('nunca se desactiva ni se le quita el rol al último Dueño activo', async () => {
    const otro = await crearAdmin({ rol: 'DUENO', correo: 'dueno2@ejemplo.com', celular: '900000009' });
    await accion(dueno, `/admin/usuarios/${otro.id}/estado`, { accion: 'desactivar' });
    expect((await pool.query('SELECT estado FROM usuarios WHERE id = $1', [otro.id])).rows[0].estado).toBe('INACTIVO');
    // Ahora `dueno` es el único Dueño activo: nadie puede desactivarlo ni bajarlo a Encargado.
    const actor = { id: otro.id, rol: 'DUENO' };
    await expect(cambiarEstadoAdmin(actor, duenoId, false)).rejects.toThrow(/último Dueño activo/);
    await expect(cambiarRolAdmin(actor, duenoId, 'ENCARGADO')).rejects.toThrow(/último Dueño activo/);
  });
});

describe('reportes y bitácora (solo Dueño)', () => {
  it('el encargado no entra a reportes ni a la bitácora', async () => {
    expect((await encargado.get('/admin/reportes')).estado).toBe(403);
    expect((await encargado.get('/admin/bitacora')).estado).toBe(403);
  });

  it('ingresos del mes = completadas + adelantos conservados (sin pendientes de verificar ni por devolver)', async () => {
    // Dentro de dos meses: a fin de mes, las reservas de las otras pruebas (hasta 14 días) caen en el siguiente.
    const mes = ahora().plus({ months: 2 }).startOf('month');
    const dia = mes.plus({ days: 1 }).toISODate();
    const c = await crearCanchaDirecta({ nombre: 'Cancha Reporte' });
    const base = { canchaId: c.id, creadoPor: duenoId, fecha: dia };
    await crearReservaDirecta({ ...base, hora: 8, estado: 'COMPLETADA', precio: '100.00', adelanto: '50.00' });
    await crearReservaDirecta({ ...base, hora: 9, estado: 'CONFIRMADA', precio: '60.00', adelanto: '30.00' });
    const cancelada = await crearReservaDirecta({ ...base, hora: 10, estado: 'CANCELADA_ADMIN', precio: '60.00', adelanto: '20.00' });
    await pool.query("UPDATE reservas SET devolucion = 'PENDIENTE' WHERE id = $1", [cancelada]);
    await crearReservaDirecta({ ...base, hora: 11, estado: 'EN_VERIFICACION', precio: '60.00', adelanto: '50.00' });

    const { html } = await dueno.get(`/admin/reportes?mes=${mes.toFormat('yyyy-MM')}`);
    expect(html).toMatch(/cifra__valor">S\/ 130\.00<\/span><span class="cifra__texto">Ingresos/);
    expect(html).toMatch(/S\/ 20\.00<\/span><span class="cifra__texto">Por devolver/);
    expect(html).toContain('Cancha Reporte');
    expect(html).not.toContain('style=');
  });

  it('un mes inválido vuelve al mes actual', async () => {
    expect((await dueno.get('/admin/reportes?mes=2026-13')).ubicacion).toBe('/admin/reportes');
  });

  it('la bitácora no está en el menú, pero el dueño la abre por su dirección; sin ingresar no se ve', async () => {
    expect((await dueno.get('/admin')).html).not.toContain('/admin/bitacora');
    expect((await dueno.get('/admin/bitacora')).estado).toBe(200);
    expect((await crearNavegador(servidor.base).get('/admin/bitacora')).ubicacion).toBe('/login?siguiente=%2Fadmin%2Fbitacora');
  });

  it('la bitácora muestra las acciones con su autor', async () => {
    const { html } = await dueno.get('/admin/bitacora');
    expect(html).toContain('CANCELAR_RESERVA_ADMIN');
    expect(html).toContain('Encargado Prueba');
  });
});
