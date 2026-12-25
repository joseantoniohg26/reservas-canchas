// Fase 6: pago con Yape, verificación, expiración automática y antiabuso.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta, crearClienteDirecto } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { crearReserva } from '../src/services/reservas.js';
import { ejecutarExpiracion, iniciarJobExpiracion } from '../src/jobs/expiracion.js';
import { eventos } from '../src/services/eventos.js';

let servidor;
let duenoId;
let encargado;
let cancha;
let n = 0;
const avisos = [];
eventos.on('horario:actualizado', (a) => avisos.push(a));
eventos.on('pago:por-verificar', (a) => avisos.push({ motivo: 'pago-registrado', ...a }));
const fecha = (dias = 3) => ahora().plus({ days: dias }).toISODate();
const estadoDe = async (id) => (await pool.query('SELECT estado FROM reservas WHERE id = $1', [id])).rows[0].estado;

/** Cliente que inicia sesión en el navegador y tiene una reserva PENDIENTE_PAGO recién creada. */
async function clienteConReserva({ inicio = 18, dias = 3 } = {}) {
  n += 1;
  const nav = crearNavegador(servidor.base);
  await nav.post('/registro', {
    nombres: 'Beto', apellidos: 'Prueba', celular: `98${String(n).padStart(7, '0')}`, correo: `beto${n}@ejemplo.com`,
    password: 'Cancha2026', confirmacion: 'Cancha2026',
  });
  const clienteId = (await pool.query('SELECT id FROM usuarios WHERE correo = $1', [`beto${n}@ejemplo.com`])).rows[0].id;
  const { id } = await crearReserva({
    usuarioId: clienteId, canchaId: cancha.id, fecha: fecha(dias), inicio, horas: 1, clave: randomUUID(),
    totalVisto: inicio >= 18 ? '80.00' : '60.00',
  });
  return { nav, clienteId, reservaId: id };
}

const pagar = (nav, id, numero) => nav.post(`/mis-reservas/${id}/pago`, { numero_operacion: numero }, { desde: `/mis-reservas/${id}` });

beforeAll(async () => {
  await reiniciarBD();
  duenoId = (await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' })).id;
  await crearAdmin({ rol: 'ENCARGADO', correo: 'encargado@ejemplo.com', celular: '900000002' });
  cancha = await crearCanchaDirecta({ nombre: 'Cancha Uno' });
  servidor = await iniciarServidor();
  encargado = crearNavegador(servidor.base);
  await encargado.ingresar('encargado@ejemplo.com', 'Clave2026');
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

beforeEach(() => {
  avisos.length = 0;
});

describe('el cliente registra su pago', () => {
  it('con un número válido pasa a EN_VERIFICACION y se avisa al panel', async () => {
    const { nav, reservaId } = await clienteConReserva({ inicio: 8 });
    const detalle = await nav.get(`/mis-reservas/${reservaId}`);
    expect(detalle.html).toContain('data-expira=');
    expect(detalle.html).toContain('Número de operación');

    const respuesta = await pagar(nav, reservaId, ' 12345678 ');
    expect(respuesta.ubicacion).toBe(`/mis-reservas/${reservaId}`);
    const { rows } = await pool.query('SELECT estado, numero_operacion FROM reservas WHERE id = $1', [reservaId]);
    expect(rows[0]).toEqual({ estado: 'EN_VERIFICACION', numero_operacion: '12345678' });
    expect(avisos).toContainEqual(expect.objectContaining({ motivo: 'pago-registrado', reservaId }));
    expect((await nav.get(`/mis-reservas/${reservaId}`)).html).toContain('Estamos revisando tu pago');
  });

  // Cada caso usa otro día para no chocar con la reserva del caso anterior.
  it.each([['abc123', 8], ['12345', 9], ['1234567890123', 10], ['12 345 678', 11], ['', 12]])('rechaza el número "%s"', async (numero, dias) => {
    const { nav, reservaId } = await clienteConReserva({ inicio: 9, dias });
    const respuesta = await pagar(nav, reservaId, numero);
    expect(respuesta.estado).toBe(422);
    expect(await estadoDe(reservaId)).toBe('PENDIENTE_PAGO');
  });

  it('un mismo número de operación no sirve para dos reservas', async () => {
    const a = await clienteConReserva({ inicio: 10 });
    const b = await clienteConReserva({ inicio: 11 });
    await pagar(a.nav, a.reservaId, '55556666');
    const repetido = await pagar(b.nav, b.reservaId, '55556666');
    expect(repetido.estado).toBe(422);
    expect(repetido.html).toContain('ya fue registrado');
    expect(await estadoDe(b.reservaId)).toBe('PENDIENTE_PAGO');
  });

  it('no se puede pagar si el plazo ya venció', async () => {
    const { nav, reservaId } = await clienteConReserva({ inicio: 12 });
    await pool.query("UPDATE reservas SET expira_en = now() - interval '1 second' WHERE id = $1", [reservaId]);
    const respuesta = await pagar(nav, reservaId, '77778888');
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('Se acabó el tiempo');
  });

  it('nadie puede registrar el pago de una reserva ajena', async () => {
    const duena = await clienteConReserva({ inicio: 13 });
    const otro = await clienteConReserva({ inicio: 14 });
    expect((await pagar(otro.nav, duena.reservaId, '11112222')).estado).toBe(404);
    expect(await estadoDe(duena.reservaId)).toBe('PENDIENTE_PAGO');
  });
});

describe('verificación por el encargado', () => {
  it('el cliente no entra a la lista de pagos', async () => {
    const { nav } = await clienteConReserva({ inicio: 15 });
    expect((await nav.get('/admin/pagos')).estado).toBe(403);
  });

  it('"Pago recibido" confirma la reserva, la registra en la bitácora y la grilla la muestra ocupada', async () => {
    const { nav, reservaId } = await clienteConReserva({ inicio: 16, dias: 4 });
    await pagar(nav, reservaId, '30000001');
    const lista = await encargado.get('/admin/pagos');
    expect(lista.html).toContain('30000001');
    expect(lista.html).toMatch(/class="contador[^"]*"[^>]*>\s*\d+/);

    await encargado.post(`/admin/pagos/${reservaId}/confirmar`, {}, { desde: '/admin/pagos' });
    expect(await estadoDe(reservaId)).toBe('CONFIRMADA');
    expect((await pool.query("SELECT 1 FROM bitacora WHERE accion = 'VERIFICAR_PAGO' AND entidad_id = $1", [reservaId])).rows).toHaveLength(1);
    expect(avisos).toContainEqual(expect.objectContaining({ motivo: 'pago-confirmado' }));
    const grilla = await crearNavegador(servidor.base).get(`/canchas/${cancha.id}?fecha=${fecha(4)}`);
    expect(grilla.html).toMatch(/data-hora="16" data-estado="OCUPADO"/);
  });

  it('"Pago no encontrado" exige motivo; con motivo rechaza y libera el horario', async () => {
    const { nav, reservaId } = await clienteConReserva({ inicio: 17, dias: 4 });
    await pagar(nav, reservaId, '30000002');
    const sinMotivo = await encargado.post(`/admin/pagos/${reservaId}/rechazar`, { motivo: 'no' }, { desde: '/admin/pagos' });
    expect(sinMotivo.estado).toBe(422);
    expect(await estadoDe(reservaId)).toBe('EN_VERIFICACION');

    await encargado.post(`/admin/pagos/${reservaId}/rechazar`, { motivo: 'No llegó ningún Yape' }, { desde: '/admin/pagos' });
    const { rows } = await pool.query('SELECT estado, motivo FROM reservas WHERE id = $1', [reservaId]);
    expect(rows[0]).toEqual({ estado: 'RECHAZADA', motivo: 'No llegó ningún Yape' });
    const grilla = await crearNavegador(servidor.base).get(`/canchas/${cancha.id}?fecha=${fecha(4)}`);
    expect(grilla.html).toMatch(/data-hora="17" data-estado="LIBRE"/);
    expect((await nav.get(`/mis-reservas/${reservaId}`)).html).toContain('No encontramos tu pago');
  });

  it('si dos encargados procesan el mismo pago, el segundo recibe un aviso y nada cambia', async () => {
    const { nav, reservaId } = await clienteConReserva({ inicio: 19, dias: 4 });
    await pagar(nav, reservaId, '30000003');
    await encargado.post(`/admin/pagos/${reservaId}/confirmar`, {}, { desde: '/admin/pagos' });
    const segundo = await encargado.post(`/admin/pagos/${reservaId}/rechazar`, { motivo: 'Intento tardío' }, { desde: '/admin/pagos' });
    expect(segundo.ubicacion).toBe('/admin/pagos');
    expect((await encargado.get('/admin/pagos')).html).toContain('ya fue procesada');
    expect(await estadoDe(reservaId)).toBe('CONFIRMADA');
  });
});

describe('expiración automática', () => {
  it('expira las PENDIENTE_PAGO vencidas, avisa y libera el horario; EN_VERIFICACION no expira', async () => {
    const vencida = await clienteConReserva({ inicio: 8, dias: 5 });
    const pagada = await clienteConReserva({ inicio: 9, dias: 5 });
    await pagar(pagada.nav, pagada.reservaId, '40000001');
    await pool.query("UPDATE reservas SET expira_en = now() - interval '1 minute' WHERE id = ANY($1)", [[vencida.reservaId, pagada.reservaId]]);

    const { expiradas } = await ejecutarExpiracion();
    expect(expiradas.map((r) => r.id)).toContain(vencida.reservaId);
    expect(await estadoDe(vencida.reservaId)).toBe('EXPIRADA');
    expect(await estadoDe(pagada.reservaId)).toBe('EN_VERIFICACION');
    expect(avisos).toContainEqual(expect.objectContaining({ canchaId: cancha.id, motivo: 'reserva-expirada' }));
  });

  it('el proceso periódico corre solo y se puede detener', async () => {
    const { reservaId } = await clienteConReserva({ inicio: 10, dias: 5 });
    await pool.query("UPDATE reservas SET expira_en = now() - interval '1 minute' WHERE id = $1", [reservaId]);
    const detener = iniciarJobExpiracion(50);
    await new Promise((r) => setTimeout(r, 300));
    detener();
    expect(await estadoDe(reservaId)).toBe('EXPIRADA');
  });
});

describe('antiabuso', () => {
  it('3 reservas expiradas en 7 días bloquean al cliente 7 días; 2 no', async () => {
    const c = await crearClienteDirecto(900);
    const base = { canchaId: cancha.id, creadoPor: duenoId, clienteId: c.id, estado: 'PENDIENTE_PAGO', expiraEn: ahora().minus({ minutes: 1 }).toISO() };
    await crearReservaDirecta({ ...base, fecha: fecha(6), hora: 8 });
    await ejecutarExpiracion();
    await crearReservaDirecta({ ...base, fecha: fecha(6), hora: 9 });
    await ejecutarExpiracion();
    expect((await pool.query('SELECT bloqueado_reservas_hasta FROM usuarios WHERE id = $1', [c.id])).rows[0].bloqueado_reservas_hasta).toBeNull();

    await crearReservaDirecta({ ...base, fecha: fecha(6), hora: 10 });
    const { bloqueados } = await ejecutarExpiracion();
    expect(bloqueados).toContain(c.id);
    const { rows } = await pool.query(
      "SELECT bloqueado_reservas_hasta > now() + interval '6 days 23 hours' AS siete_dias FROM usuarios WHERE id = $1", [c.id],
    );
    expect(rows[0].siete_dias).toBe(true);
    expect((await pool.query("SELECT 1 FROM bitacora WHERE accion = 'BLOQUEO_RESERVAS_AUTOMATICO' AND entidad_id = $1", [c.id])).rows).toHaveLength(1);

    await expect(crearReserva({ usuarioId: c.id, canchaId: cancha.id, fecha: fecha(7), inicio: 8, horas: 1, clave: randomUUID(), totalVisto: '60.00' }))
      .rejects.toThrow(/no puedes reservar hasta el/);
  });

  it('las expiraciones de hace más de 7 días no cuentan', async () => {
    const c = await crearClienteDirecto(901);
    const base = { canchaId: cancha.id, creadoPor: duenoId, clienteId: c.id, estado: 'PENDIENTE_PAGO', expiraEn: ahora().minus({ minutes: 1 }).toISO() };
    for (const hora of [11, 12]) {
      await crearReservaDirecta({ ...base, fecha: fecha(6), hora });
      await ejecutarExpiracion();
    }
    await pool.query("UPDATE reservas SET actualizado_en = now() - interval '8 days' WHERE cliente_id = $1", [c.id]);
    await crearReservaDirecta({ ...base, fecha: fecha(6), hora: 13 });
    const { bloqueados } = await ejecutarExpiracion();
    expect(bloqueados).not.toContain(c.id);
  });

  it('cancelar una reserva pendiente no cuenta como expiración', async () => {
    const c = await crearClienteDirecto(902);
    for (const hora of [14, 15, 16]) {
      await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, clienteId: c.id, fecha: fecha(6), hora, estado: 'CANCELADA_CLIENTE' });
    }
    const { bloqueados } = await ejecutarExpiracion();
    expect(bloqueados).not.toContain(c.id);
  });
});
