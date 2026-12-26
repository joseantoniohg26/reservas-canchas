// Fase 5: reservas del cliente con protección contra cruce, idempotencia y concurrencia.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta, crearClienteDirecto } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { crearReserva, MENSAJE_CRUCE } from '../src/services/reservas.js';
import { ErrorReserva } from '../src/services/errores.js';
import { eventos } from '../src/services/eventos.js';

let servidor;
let admin;
let cancha;
let n = 0; // contador para crear clientes y fechas distintas
const fecha = (dias = 3) => ahora().plus({ days: dias }).toISODate();
const avisos = [];
eventos.on('horario:actualizado', (a) => avisos.push(a));

async function registrar(nav, i) {
  await nav.post('/registro', {
    nombres: 'Ana', apellidos: 'Prueba', celular: `98${String(i).padStart(7, '0')}`,
    correo: `ana${i}@ejemplo.com`, password: 'Cancha2026', confirmacion: 'Cancha2026',
  });
  const { rows } = await pool.query('SELECT id FROM usuarios WHERE correo = $1', [`ana${i}@ejemplo.com`]);
  return rows[0].id;
}

/** Abre el resumen y lo confirma, como haría el cliente en el navegador. */
async function reservar(nav, { inicio = 18, horas = 2, dia = fecha(), acepto = true, total, canchaId = cancha.id, pago } = {}) {
  const url = `/reservar?cancha=${canchaId}&fecha=${dia}&inicio=${inicio}&horas=${horas}`;
  const resumen = await nav.get(url);
  const campo = (nombre) => resumen.html.match(new RegExp(`name="${nombre}" value="([^"]+)"`))?.[1];
  const formulario = {
    cancha: String(canchaId), fecha: dia, inicio: String(inicio), horas: campo('horas') ?? String(horas),
    clave: campo('clave'), total_visto: total ?? campo('total_visto'),
  };
  if (acepto) formulario.acepto = 'on';
  if (pago) formulario.pago = pago;
  const respuesta = await nav.post('/reservar', formulario, { desde: url });
  return { resumen, formulario, respuesta, url };
}

const nuevoCliente = async () => {
  n += 1;
  const nav = crearNavegador(servidor.base);
  const id = await registrar(nav, n);
  return { nav, id };
};

beforeAll(async () => {
  await reiniciarBD();
  admin = await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' });
  cancha = await crearCanchaDirecta({ nombre: 'Cancha Uno', dia: '60.00', noche: '80.00' });
  servidor = await iniciarServidor();
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

beforeEach(() => {
  avisos.length = 0;
});

describe('flujo completo de reserva', () => {
  it('resumen con precio del servidor → confirmar → PENDIENTE_PAGO con adelanto y plazo', async () => {
    const { nav } = await nuevoCliente();
    const { resumen, respuesta } = await reservar(nav, { inicio: 17, horas: 2 });
    expect(resumen.html).toContain('S/ 140.00'); // 17:00 día (60) + 18:00 noche (80)
    expect(resumen.html).toContain('S/ 70.00'); // adelanto 50 %
    expect(respuesta.estado).toBe(302);
    expect(respuesta.ubicacion).toMatch(/^\/mis-reservas\/\d+$/);

    const { rows } = await pool.query(
      `SELECT estado, precio_total, monto_adelanto, metodo_pago, horas,
              round(extract(epoch FROM expira_en - now()) / 60) AS minutos,
              to_char(lower(rango) AT TIME ZONE 'America/Lima', 'HH24:MI') AS inicio
       FROM reservas WHERE id = $1`,
      [Number(respuesta.ubicacion.split('/').pop())],
    );
    expect(rows[0]).toMatchObject({ estado: 'PENDIENTE_PAGO', precio_total: '140.00', monto_adelanto: '70.00', metodo_pago: 'YAPE', horas: 2, inicio: '17:00' });
    expect(Number(rows[0].minutos)).toBe(20);

    const detalle = await nav.get(respuesta.ubicacion);
    expect(detalle.html).toContain('Paga el adelanto');
    expect(detalle.html).toContain('900000000'); // número Yape configurado
    expect(avisos).toContainEqual(expect.objectContaining({ canchaId: cancha.id, motivo: 'reserva-creada' }));

    const grilla = await crearNavegador(servidor.base).get(`/canchas/${cancha.id}?fecha=${fecha()}`);
    expect(grilla.html).toMatch(/data-hora="17" data-estado="EN_PROCESO"/);
    expect(grilla.html).toMatch(/data-hora="18" data-estado="EN_PROCESO"/);
  });

  it('al tocar una hora en la grilla el resumen empieza en 1 hora, con el precio de esa hora', async () => {
    const { nav, id } = await nuevoCliente();
    const grilla = await nav.get(`/canchas/${cancha.id}?fecha=${fecha(12)}`);
    // Se sigue el enlace real de la grilla, no una dirección armada en la prueba.
    const enlace = grilla.html.match(/href="(\/reservar\?[^"]*inicio=10)"/)[1].replaceAll('&amp;', '&');
    const { html } = await nav.get(enlace);
    expect(html).toContain('10:00 a 11:00\u00a0a.\u00a0m.');
    expect(html).toMatch(/name="horas" value="1"/);
    expect(html).toMatch(/name="total_visto" value="60\.00"/);

    const campo = (nombre) => html.match(new RegExp(`name="${nombre}" value="([^"]+)"`))[1];
    await nav.post('/reservar', {
      cancha: campo('cancha'), fecha: campo('fecha'), inicio: campo('inicio'), horas: campo('horas'),
      clave: campo('clave'), total_visto: campo('total_visto'), acepto: 'on',
    }, { desde: enlace });
    const { rows } = await pool.query('SELECT horas, precio_total FROM reservas WHERE cliente_id = $1', [id]);
    expect(rows).toEqual([{ horas: 1, precio_total: '60.00' }]);
  });

  it('un cliente nuevo elige su hora, crea su cuenta y vuelve a esa misma hora', async () => {
    const nav = crearNavegador(servidor.base);
    const eleccion = `/reservar?cancha=${cancha.id}&fecha=${fecha(12)}&inicio=15`;
    const login = await nav.get((await nav.get(eleccion)).ubicacion);
    const aRegistro = login.html.match(/href="(\/registro[^"]*)"[^>]*>Crea una aquí/)[1].replaceAll('&amp;', '&');
    const registro = await nav.get(aRegistro);
    const siguiente = registro.html.match(/name="siguiente" value="([^"]+)"/)[1].replaceAll('&amp;', '&');
    expect(siguiente).toBe(eleccion);

    n += 1;
    const datos = {
      nombres: 'Nuevo', apellidos: 'Cliente', celular: `98${String(n).padStart(7, '0')}`, correo: `nuevo${n}@ejemplo.com`,
      password: 'Cancha2026', confirmacion: 'Cancha2026', siguiente,
    };
    // Si se equivoca en un dato, la hora elegida tampoco se pierde.
    const conError = await nav.post('/registro', { ...datos, confirmacion: 'otra' }, { desde: aRegistro });
    expect(conError.html).toMatch(/name="siguiente" value="\/reservar/);

    const listo = await nav.post('/registro', datos, { desde: aRegistro });
    expect(listo.ubicacion).toBe(eleccion);
    expect((await nav.get(listo.ubicacion)).html).toContain('3:00 a 4:00\u00a0p.\u00a0m.');
  });

  it('el registro no redirige a otro sitio', async () => {
    const nav = crearNavegador(servidor.base);
    n += 1;
    const respuesta = await nav.post('/registro', {
      nombres: 'Nuevo', apellidos: 'Cliente', celular: `98${String(n).padStart(7, '0')}`, correo: `nuevo${n}@ejemplo.com`,
      password: 'Cancha2026', confirmacion: 'Cancha2026', siguiente: '//sitio-malicioso.com',
    });
    expect(respuesta.ubicacion).toBe('/');
  });

  it('sin marcar "Acepto las condiciones" no se reserva', async () => {
    const { nav, id } = await nuevoCliente();
    const { respuesta } = await reservar(nav, { inicio: 9, horas: 1, acepto: false });
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('Debes aceptar las condiciones');
    expect((await pool.query('SELECT 1 FROM reservas WHERE cliente_id = $1', [id])).rows).toHaveLength(0);
  });

  it('si la configuración no exige adelanto, queda CONFIRMADA (pago en el local)', async () => {
    await pool.query('UPDATE configuracion SET exige_adelanto = false');
    const { nav, id } = await nuevoCliente();
    await reservar(nav, { inicio: 10, horas: 1 });
    await pool.query('UPDATE configuracion SET exige_adelanto = true');
    const { rows } = await pool.query('SELECT estado, monto_adelanto, metodo_pago, expira_en FROM reservas WHERE cliente_id = $1', [id]);
    expect(rows[0]).toEqual({ estado: 'CONFIRMADA', monto_adelanto: '0.00', metodo_pago: 'EFECTIVO', expira_en: null });
  });

  it('pagar todo: se yapea el total y en la cancha ya no debe nada', async () => {
    const { nav } = await nuevoCliente();
    const { resumen, respuesta } = await reservar(nav, { inicio: 17, horas: 2, dia: fecha(13), pago: 'COMPLETO' });
    expect(resumen.html).toMatch(/value="ADELANTO" checked/); // si no elige nada, paga el adelanto
    const id = Number(respuesta.ubicacion.split('/').pop());
    const guardada = async () => (await pool.query('SELECT estado, precio_total, monto_adelanto, devolucion FROM reservas WHERE id = $1', [id])).rows[0];
    expect(await guardada()).toMatchObject({ estado: 'PENDIENTE_PAGO', precio_total: '140.00', monto_adelanto: '140.00' });
    const porPagar = (await nav.get(respuesta.ubicacion)).html;
    expect(porPagar).toContain('Paga tu reserva');
    expect(porPagar).toContain('<strong class="pago__monto">S/ 140.00</strong>');

    await pool.query("UPDATE reservas SET estado = 'CONFIRMADA', expira_en = NULL WHERE id = $1", [id]);
    const confirmada = (await nav.get(respuesta.ubicacion)).html;
    expect(confirmada).toContain('Nada, ya pagaste todo');
    expect(confirmada).toContain('Si cancelas ahora, te devolvemos lo que pagaste.');
    await nav.post(`${respuesta.ubicacion}/cancelar`, {}, { desde: respuesta.ubicacion });
    expect(await guardada()).toMatchObject({ estado: 'CANCELADA_CLIENTE', monto_adelanto: '140.00', devolucion: 'PENDIENTE' });
  });

  it('una opción de pago inventada se rechaza y no crea la reserva', async () => {
    const { nav, id } = await nuevoCliente();
    const { respuesta } = await reservar(nav, { inicio: 10, horas: 1, dia: fecha(13), pago: '1.00' });
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('Elige cuánto pagas ahora');
    expect((await pool.query('SELECT 1 FROM reservas WHERE cliente_id = $1', [id])).rows).toHaveLength(0);
  });

  it('si falta aceptar las condiciones, se conserva la opción de pagar todo', async () => {
    const { nav } = await nuevoCliente();
    const { respuesta } = await reservar(nav, { inicio: 10, horas: 1, dia: fecha(13), pago: 'COMPLETO', acepto: false });
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toMatch(/value="COMPLETO" checked/);
  });

  it('sin adelanto exigido, pedir pagar todo no cobra nada por Yape', async () => {
    await pool.query('UPDATE configuracion SET exige_adelanto = false');
    const { nav, id } = await nuevoCliente();
    const { resumen } = await reservar(nav, { inicio: 11, horas: 1, dia: fecha(13), pago: 'COMPLETO' });
    await pool.query('UPDATE configuracion SET exige_adelanto = true');
    expect(resumen.html).not.toContain('name="pago"');
    const { rows } = await pool.query('SELECT estado, monto_adelanto, metodo_pago FROM reservas WHERE cliente_id = $1', [id]);
    expect(rows[0]).toEqual({ estado: 'CONFIRMADA', monto_adelanto: '0.00', metodo_pago: 'EFECTIVO' });
  });

  it('con adelanto del 100 % no hay nada que elegir: se paga el total', async () => {
    await pool.query('UPDATE configuracion SET porcentaje_adelanto = 100');
    const { nav, id } = await nuevoCliente();
    const { resumen } = await reservar(nav, { inicio: 12, horas: 1, dia: fecha(13) });
    await pool.query('UPDATE configuracion SET porcentaje_adelanto = 50');
    expect(resumen.html).not.toContain('name="pago"');
    expect(resumen.html).toContain('Pagas todo ahora, por Yape o Plin.');
    const { rows } = await pool.query('SELECT precio_total, monto_adelanto FROM reservas WHERE cliente_id = $1', [id]);
    expect(rows[0]).toEqual({ precio_total: '60.00', monto_adelanto: '60.00' });
  });

  it('un visitante va al login y vuelve al resumen que eligió', async () => {
    const nav = crearNavegador(servidor.base);
    const url = `/reservar?cancha=${cancha.id}&fecha=${fecha()}&inicio=11`;
    const respuesta = await nav.get(url);
    expect(respuesta.ubicacion).toBe(`/login?siguiente=${encodeURIComponent(url)}`);
  });

  it('un administrador no reserva desde el flujo de clientes', async () => {
    const nav = crearNavegador(servidor.base);
    await nav.ingresar('dueno@ejemplo.com', 'Clave2026');
    expect((await nav.get(`/reservar?cancha=${cancha.id}&fecha=${fecha()}&inicio=11`)).estado).toBe(403);
  });
});

describe('idempotencia y precio', () => {
  it('el mismo formulario enviado dos veces (doble clic, atrás + reenviar) crea UNA sola reserva', async () => {
    const { nav, id } = await nuevoCliente();
    const { formulario, respuesta } = await reservar(nav, { inicio: 12, horas: 1 });
    // Como el navegador al volver atrás: reenvía el MISMO formulario (misma clave) con el token de la sesión.
    const otraVez = await nav.post('/reservar', { ...formulario, acepto: 'on' }, { desde: '/mis-reservas' });
    expect(otraVez.ubicacion).toBe(respuesta.ubicacion);
    expect((await pool.query('SELECT count(*)::int AS total FROM reservas WHERE cliente_id = $1', [id])).rows[0].total).toBe(1);
  });

  it('el precio enviado por el navegador se ignora: si no coincide, se muestra el real y se pide reconfirmar', async () => {
    const { nav, id } = await nuevoCliente();
    const { respuesta } = await reservar(nav, { inicio: 13, horas: 1, total: '1.00' });
    expect(respuesta.estado).toBe(409);
    expect(respuesta.html).toContain('El precio cambió');
    expect(respuesta.html).toContain('value="60.00"');
    expect((await pool.query('SELECT 1 FROM reservas WHERE cliente_id = $1', [id])).rows).toHaveLength(0);
  });

  it('si el dueño cambia el precio mientras el cliente mira el resumen, se avisa', async () => {
    const otra = await crearCanchaDirecta({ nombre: 'Cancha Precio', dia: '50.00', noche: '50.00' });
    const { nav } = await nuevoCliente();
    const url = `/reservar?cancha=${otra.id}&fecha=${fecha()}&inicio=10&horas=1`;
    const resumen = await nav.get(url);
    const clave = resumen.html.match(/name="clave" value="([^"]+)"/)[1];
    await pool.query("UPDATE canchas SET precio_dia = '55.00', precio_noche = '55.00' WHERE id = $1", [otra.id]);
    const respuesta = await nav.post('/reservar', {
      cancha: String(otra.id), fecha: fecha(), inicio: '10', horas: '1', clave, total_visto: '50.00', acepto: 'on',
    }, { desde: url });
    expect(respuesta.estado).toBe(409);
    expect(respuesta.html).toContain('S/ 55.00');
  });
});

describe('reglas al reservar', () => {
  it('rechaza una reserva que cruza la hora de cierre (cierre 23:00)', async () => {
    const c = await crearClienteDirecto(500);
    await expect(crearReserva({ usuarioId: c.id, canchaId: cancha.id, fecha: fecha(), inicio: 22, horas: 2, clave: randomUUID(), totalVisto: '160.00' }))
      .rejects.toThrow(/atendemos de 8\u00a0a\.\u00a0m\. a 11\u00a0p\.\u00a0m\./);
  });

  it('rechaza si una hora intermedia está ocupada (responde 409 y muestra la grilla)', async () => {
    const dia = fecha(4);
    await crearReservaDirecta({ canchaId: cancha.id, creadoPor: admin.id, fecha: dia, hora: 15, estado: 'CONFIRMADA' });
    const c = await crearClienteDirecto(501);
    await expect(crearReserva({ usuarioId: c.id, canchaId: cancha.id, fecha: dia, inicio: 14, horas: 3, clave: randomUUID(), totalVisto: '180.00' }))
      .rejects.toMatchObject({ message: MENSAJE_CRUCE, estado: 409 });
  });

  it('para hoy exige al menos 30 minutos de anticipación', async () => {
    const hoy = ahora();
    await pool.query('UPDATE horarios_atencion SET apertura = 0, cierre = 24 WHERE dia_semana = $1', [hoy.weekday]);
    const c = await crearClienteDirecto(502);
    await expect(crearReserva({ usuarioId: c.id, canchaId: cancha.id, fecha: hoy.toISODate(), inicio: hoy.hour, horas: 1, clave: randomUUID(), totalVisto: '60.00' }))
      .rejects.toThrow(/30 minutos/);
    await pool.query('UPDATE horarios_atencion SET apertura = 8, cierre = 23 WHERE dia_semana = $1', [hoy.weekday]);
  });

  it('máximo 1 pendiente de pago y 2 reservas activas por cliente', async () => {
    const c = await crearClienteDirecto(503);
    const base = { usuarioId: c.id, canchaId: cancha.id, fecha: fecha(5), horas: 1, totalVisto: '60.00' };
    const primera = await crearReserva({ ...base, inicio: 8, clave: randomUUID() });
    await expect(crearReserva({ ...base, inicio: 9, clave: randomUUID() })).rejects.toThrow(/sin pagar/);
    await pool.query("UPDATE reservas SET estado = 'CONFIRMADA' WHERE id = $1", [primera.id]);
    await crearReserva({ ...base, inicio: 9, clave: randomUUID() });
    await pool.query("UPDATE reservas SET estado = 'CONFIRMADA' WHERE cliente_id = $1", [c.id]);
    await expect(crearReserva({ ...base, inicio: 10, clave: randomUUID() })).rejects.toThrow(/como máximo 2 reservas activas/);
  });

  it('un cliente suspendido o bloqueado por expiraciones recibe un mensaje claro', async () => {
    const suspendido = await crearClienteDirecto(504, { estado: 'SUSPENDIDO' });
    const bloqueado = await crearClienteDirecto(505, { bloqueadoHasta: ahora().plus({ days: 7 }).toISO() });
    const datos = { canchaId: cancha.id, fecha: fecha(6), inicio: 8, horas: 1, totalVisto: '60.00' };
    await expect(crearReserva({ ...datos, usuarioId: suspendido.id, clave: randomUUID() })).rejects.toThrow(/suspendida/);
    await expect(crearReserva({ ...datos, usuarioId: bloqueado.id, clave: randomUUID() })).rejects.toThrow(/no puedes reservar hasta el/);
  });

  it('antes de reservar expira las pendientes vencidas y libera su horario', async () => {
    const dia = fecha(7);
    const vencida = await crearReservaDirecta({
      canchaId: cancha.id, creadoPor: admin.id, fecha: dia, hora: 20, estado: 'PENDIENTE_PAGO', expiraEn: ahora().minus({ minutes: 1 }).toISO(),
    });
    const c = await crearClienteDirecto(506);
    const nueva = await crearReserva({ usuarioId: c.id, canchaId: cancha.id, fecha: dia, inicio: 20, horas: 1, clave: randomUUID(), totalVisto: '80.00' });
    expect(nueva.id).toBeGreaterThan(vencida);
    expect((await pool.query('SELECT estado FROM reservas WHERE id = $1', [vencida])).rows[0].estado).toBe('EXPIRADA');
    expect(avisos).toContainEqual(expect.objectContaining({ motivo: 'reserva-expirada' }));
  });
});

describe('concurrencia (núcleo distribuido)', () => {
  it('10 clientes reservan la MISMA hora a la vez: exactamente 1 lo logra', async () => {
    const dia = fecha(8);
    const clientes = await Promise.all(Array.from({ length: 10 }, (_, i) => crearClienteDirecto(600 + i)));
    const resultados = await Promise.allSettled(clientes.map((c) => crearReserva({
      usuarioId: c.id, canchaId: cancha.id, fecha: dia, inicio: 19, horas: 1, clave: randomUUID(), totalVisto: '80.00',
    })));

    const exitos = resultados.filter((r) => r.status === 'fulfilled');
    const rechazos = resultados.filter((r) => r.status === 'rejected');
    expect(exitos).toHaveLength(1);
    expect(rechazos).toHaveLength(9);
    for (const r of rechazos) {
      expect(r.reason).toBeInstanceOf(ErrorReserva);
      expect(r.reason).toMatchObject({ message: MENSAJE_CRUCE, estado: 409 });
    }
    const { rows } = await pool.query(
      `SELECT count(*)::int AS total FROM reservas
       WHERE cancha_id = $1 AND estado IN ('PENDIENTE_PAGO', 'EN_VERIFICACION', 'CONFIRMADA')
         AND rango && tstzrange($2::timestamptz, $3::timestamptz)`,
      [cancha.id, `${dia} 19:00-05`, `${dia} 20:00-05`],
    );
    expect(rows[0].total).toBe(1);
  });

  it('5 envíos simultáneos del MISMO formulario devuelven la misma reserva', async () => {
    const c = await crearClienteDirecto(700);
    const clave = randomUUID();
    const resultados = await Promise.all(Array.from({ length: 5 }, () => crearReserva({
      usuarioId: c.id, canchaId: cancha.id, fecha: fecha(9), inicio: 9, horas: 1, clave, totalVisto: '60.00',
    })));
    expect(new Set(resultados.map((r) => r.id)).size).toBe(1);
    expect(resultados.filter((r) => !r.repetida)).toHaveLength(1);
  });
});

describe('mis reservas y cancelación', () => {
  it('un cliente no puede ver ni cancelar la reserva de otro cambiando el id (IDOR)', async () => {
    const duena = await nuevoCliente();
    const { respuesta } = await reservar(duena.nav, { inicio: 8, horas: 1, dia: fecha(10) });
    const id = respuesta.ubicacion.split('/').pop();
    const intruso = await nuevoCliente();
    expect((await intruso.nav.get(`/mis-reservas/${id}`)).estado).toBe(404);
    expect((await intruso.nav.post(`/mis-reservas/${id}/cancelar`, {}, { desde: '/mis-reservas' })).estado).toBe(404);
    expect((await pool.query('SELECT estado FROM reservas WHERE id = $1', [id])).rows[0].estado).toBe('PENDIENTE_PAGO');
  });

  it('cancelar una pendiente la libera sin devolución', async () => {
    const { nav } = await nuevoCliente();
    const { respuesta } = await reservar(nav, { inicio: 9, horas: 1, dia: fecha(10) });
    const cancelar = await nav.post(`${respuesta.ubicacion}/cancelar`, {}, { desde: respuesta.ubicacion });
    expect(cancelar.ubicacion).toBe(respuesta.ubicacion);
    const { rows } = await pool.query('SELECT estado, devolucion FROM reservas WHERE id = $1', [respuesta.ubicacion.split('/').pop()]);
    expect(rows[0]).toEqual({ estado: 'CANCELADA_CLIENTE', devolucion: 'NO_APLICA' });
    expect(avisos).toContainEqual(expect.objectContaining({ motivo: 'reserva-cancelada' }));
  });

  it('cancelar una confirmada con tiempo deja la devolución pendiente', async () => {
    const { nav, id } = await nuevoCliente();
    const reservaId = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: id, clienteId: id, fecha: fecha(11), hora: 10, adelanto: '30.00' });
    await nav.post(`/mis-reservas/${reservaId}/cancelar`, {}, { desde: `/mis-reservas/${reservaId}` });
    const { rows } = await pool.query('SELECT estado, devolucion FROM reservas WHERE id = $1', [reservaId]);
    expect(rows[0]).toEqual({ estado: 'CANCELADA_CLIENTE', devolucion: 'PENDIENTE' });
    expect((await pool.query("SELECT 1 FROM bitacora WHERE accion = 'CANCELAR_RESERVA_CLIENTE' AND entidad_id = $1", [reservaId])).rows).toHaveLength(1);
  });

  it('a menos de 3 horas del inicio el cliente ya no puede cancelar', async () => {
    const { nav, id } = await nuevoCliente();
    const pronto = ahora().plus({ hours: 2 }).startOf('hour');
    const reservaId = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: id, clienteId: id, fecha: pronto.toISODate(), hora: pronto.hour });
    const detalle = await nav.get(`/mis-reservas/${reservaId}`);
    expect(detalle.html).toContain('Solo puedes cancelar hasta 3 h antes');
    await nav.post(`/mis-reservas/${reservaId}/cancelar`, {}, { desde: '/mis-reservas' });
    expect((await pool.query('SELECT estado FROM reservas WHERE id = $1', [reservaId])).rows[0].estado).toBe('CONFIRMADA');
  });
});
