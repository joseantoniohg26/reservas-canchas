// Fase 9: casos límite y seguridad (secciones 12 y 13 de la especificación).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import express from 'express';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { crearLimitador } from '../src/middlewares/limites.js';
import { imagen, recurso } from '../src/config/imagenes.js';
import { manejadorErrores } from '../src/middlewares/errores.js';

const ejecutar = promisify(execFile);
let servidor;
let dueno;
let duenoId;
let cancha;
const fecha = (dias = 3) => ahora().plus({ days: dias }).toISODate();

async function registrar(nav, correo, celular) {
  await nav.post('/registro', { nombres: 'Sofia', apellidos: 'Prueba', celular, correo, password: 'Cancha2026', confirmacion: 'Cancha2026' });
}

beforeAll(async () => {
  await reiniciarBD();
  duenoId = (await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' })).id;
  cancha = await crearCanchaDirecta({ nombre: 'Cancha Uno' });
  servidor = await iniciarServidor();
  dueno = crearNavegador(servidor.base);
  await dueno.ingresar('dueno@ejemplo.com', 'Clave2026');
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

describe('sesión vencida durante una reserva', () => {
  it('al confirmar sin sesión va al login y, al ingresar, vuelve a la misma selección', async () => {
    const nav = crearNavegador(servidor.base);
    await registrar(nav, 'sofia@ejemplo.com', '981000001');
    const resumen = await nav.get(`/reservar?cancha=${cancha.id}&fecha=${fecha()}&inicio=10&horas=2`);
    const clave = resumen.html.match(/name="clave" value="([^"]+)"/)[1];
    nav.cookies.clear(); // la cookie de sesión venció

    const respuesta = await nav.post('/reservar', {
      cancha: String(cancha.id), fecha: fecha(), inicio: '10', horas: '2', clave, total_visto: '120.00', acepto: 'on',
    }, { csrf: false });
    const volver = `/reservar?cancha=${cancha.id}&fecha=${fecha()}&inicio=10&horas=2`;
    expect(respuesta.ubicacion).toBe(`/login?siguiente=${encodeURIComponent(volver)}`);
    expect((await pool.query('SELECT count(*)::int AS total FROM reservas')).rows[0].total).toBe(0);

    const login = await nav.ingresar('sofia@ejemplo.com', 'Cancha2026', volver);
    expect(login.ubicacion).toBe(volver);
    expect((await nav.get(volver)).html).toContain('Confirmar reserva');
  });
});

describe('peticiones directas (sin la interfaz) tienen las mismas reglas', () => {
  it('JSON con token válido: el rol enviado se ignora y las validaciones aplican igual', async () => {
    const nav = crearNavegador(servidor.base);
    const token = (await nav.get('/registro')).html.match(/name="_csrf" value="([^"]+)"/)[1];
    const enviar = (cuerpo) => fetch(`${servidor.base}/registro`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/json', 'x-csrf-token': token, cookie: [...nav.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: JSON.stringify(cuerpo),
    });
    const malo = await enviar({ nombres: 'Hack<b>', apellidos: 'Er', celular: '1', correo: 'x', password: 'a', confirmacion: 'b' });
    expect(malo.status).toBe(422);
    const bueno = await enviar({ nombres: 'Api', apellidos: 'Directa', celular: '981000002', correo: 'api@ejemplo.com', password: 'Cancha2026', confirmacion: 'Cancha2026', rol: 'DUENO' });
    expect(bueno.status).toBe(302);
    expect((await pool.query("SELECT rol FROM usuarios WHERE correo = 'api@ejemplo.com'")).rows[0].rol).toBe('CLIENTE');
  });

  it('sin token CSRF, ni con JSON se acepta nada', async () => {
    const respuesta = await fetch(`${servidor.base}/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ correo: 'dueno@ejemplo.com', password: 'Clave2026' }),
    });
    expect(respuesta.status).toBe(403);
  });
});

describe('XSS: todo lo que escriben los usuarios se muestra escapado', () => {
  const ataque = '<script>alert(1)</script>';

  it('en la dirección del complejo (visible en todas las páginas)', async () => {
    await dueno.post('/admin/configuracion', {
      nombre_complejo: 'Complejo', direccion: `${ataque} Av. Principal`, telefono: '982111222', exige_adelanto: 'on',
      porcentaje_adelanto: '50', yape_numero: '982111222', yape_titular: 'Titular Prueba', minutos_pago: '20',
      horas_devolucion: '24', horas_cancelacion: '3', dias_ventana: '14', hora_nocturna: '18',
    }, { desde: '/admin/configuracion' });
    const { html } = await crearNavegador(servidor.base).get('/');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Av. Principal');
    expect(html).not.toContain(ataque);
  });

  it('en el motivo de un bloqueo y en el de una cancelación', async () => {
    await dueno.post('/admin/bloqueos', {
      cancha_id: String(cancha.id), fecha_inicio: fecha(5), hora_inicio: '8', fecha_fin: fecha(5), hora_fin: '9', motivo: `${ataque} lluvia`,
    }, { desde: '/admin/bloqueos' });
    expect((await dueno.get('/admin/bloqueos')).html).not.toContain(ataque);

    const id = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, fecha: fecha(6), hora: 18 });
    await dueno.post(`/admin/reservas/${id}/cancelar`, { motivo: `<img src=x onerror=alert(1)>` }, { desde: '/admin' });
    const { html } = await dueno.get(`/admin/hoy?fecha=${fecha(6)}`);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });
});

describe('inyección SQL: las consultas son parametrizadas', () => {
  it.each(["' OR '1'='1", "'; DROP TABLE usuarios; --"])('la búsqueda de clientes con %s no rompe ni filtra de más', async (texto) => {
    const respuesta = await dueno.get(`/admin/usuarios?q=${encodeURIComponent(texto)}`);
    expect(respuesta.estado).toBe(200);
    expect(respuesta.html).toContain('No se encontraron clientes');
    expect((await pool.query('SELECT count(*)::int AS total FROM usuarios')).rows[0].total).toBeGreaterThan(0);
  });

  it('el login con un "correo" malicioso responde el mensaje de siempre', async () => {
    const respuesta = await crearNavegador(servidor.base).ingresar("' OR 1=1 --", 'x');
    expect(respuesta.estado).toBe(401);
    expect(respuesta.html).toContain('Correo o contraseña incorrectos');
  });
});

describe('límite de peticiones por IP', () => {
  it('después del máximo de envíos responde 429 con un mensaje claro', async () => {
    const app = express();
    app.set('views', path.resolve('src/views'));
    app.set('view engine', 'ejs');
    app.locals.imagen = imagen;
    app.locals.recurso = recurso;
    app.post('/login', crearLimitador(3), (req, res) => res.send('ok'));
    const prueba = app.listen(0);
    const url = `http://127.0.0.1:${prueba.address().port}/login`;
    const estados = [];
    for (let i = 0; i < 4; i += 1) estados.push((await fetch(url, { method: 'POST' })).status);
    const bloqueada = await fetch(url, { method: 'POST' });
    prueba.close();
    expect(estados).toEqual([200, 200, 200, 429]);
    expect(await bloqueada.text()).toContain('Demasiados intentos');
  });
});

describe('errores internos', () => {
  it('el usuario ve un mensaje amigable; el detalle solo va al log', () => {
    const registro = vi.spyOn(console, 'error').mockImplementation(() => {});
    let vista;
    const res = {
      headersSent: false,
      status(codigo) { this.codigo = codigo; return this; },
      render(nombre, datos) { vista = { nombre, datos }; },
    };
    manejadorErrores(new Error('relation "reservas" does not exist'), { method: 'GET', originalUrl: '/x' }, res, () => {});
    expect(res.codigo).toBe(500);
    expect(vista.datos.mensaje).toBe('Tuvimos un problema al procesar tu solicitud. Intenta de nuevo en unos minutos.');
    expect(JSON.stringify(vista)).not.toContain('relation');
    expect(registro).toHaveBeenCalled();
    registro.mockRestore();
  });
});

describe('comando de emergencia admin:recuperar', () => {
  const correr = (...args) => ejecutar('node', ['scripts/admin-recuperar.js', ...args], { env: process.env }).catch((e) => e);

  it('genera una temporal para el Dueño, la muestra una vez, obliga a cambiarla y lo registra', async () => {
    const { stdout } = await correr('--email=DUENO@ejemplo.com');
    const temporal = stdout.match(/^\s{4}(\S+)$/m)[1];
    const login = await crearNavegador(servidor.base).ingresar('dueno@ejemplo.com', temporal);
    expect(login.ubicacion).toBe('/cambiar-password');
    const { rows } = await pool.query("SELECT usuario_id, detalle FROM bitacora WHERE accion = 'RECUPERACION_EMERGENCIA'");
    expect(rows).toHaveLength(1);
    expect(rows[0].usuario_id).toBeNull();
    expect(JSON.stringify(rows[0].detalle)).not.toContain(temporal);
  });

  it('no toca cuentas que no son de un Dueño activo', async () => {
    const resultado = await correr('--email=sofia@ejemplo.com');
    expect(resultado.code).toBe(1);
    expect(resultado.stderr).toContain('No hay un Dueño activo');
  });
});
