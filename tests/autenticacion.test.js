import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearUsuarioAdmin } from '../src/services/usuarios.js';

let servidor;
const nuevo = () => crearNavegador(servidor.base);

const datosCliente = (extra = {}) => ({
  nombres: 'ana lucía',
  apellidos: 'quispe mamani',
  celular: '987654321',
  correo: 'Ana@Ejemplo.com',
  password: 'Cancha2026',
  confirmacion: 'Cancha2026',
  ...extra,
});

async function ingresar(navegador, correo, password, siguiente) {
  const campos = { correo, password };
  if (siguiente) campos.siguiente = siguiente;
  return navegador.post('/login', campos, { desde: '/login' });
}

beforeAll(async () => {
  await reiniciarBD();
  servidor = await iniciarServidor();
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

describe('registro', () => {
  it('crea siempre un CLIENTE (aunque el navegador envíe rol=DUENO) y deja la sesión iniciada', async () => {
    const nav = nuevo();
    const respuesta = await nav.post('/registro', datosCliente({ rol: 'DUENO' }));
    expect(respuesta.estado).toBe(302);
    expect(respuesta.ubicacion).toBe('/');

    const { rows } = await pool.query("SELECT nombres, apellidos, correo, rol, password_hash FROM usuarios WHERE correo = 'ana@ejemplo.com'");
    expect(rows[0]).toMatchObject({ nombres: 'Ana Lucía', apellidos: 'Quispe Mamani', rol: 'CLIENTE' });
    expect(rows[0].password_hash).toMatch(/^\$2b\$12\$/); // bcrypt costo 12

    const portada = await nav.get('/');
    expect(portada.html).toContain('¡Bienvenido, Ana Lucía!');
    expect(portada.html).toContain('Mis reservas');
  });

  it('rechaza un correo o celular ya registrado con un mensaje en el campo', async () => {
    const porCorreo = await nuevo().post('/registro', datosCliente({ celular: '912345678', correo: 'ANA@ejemplo.com' }));
    expect(porCorreo.estado).toBe(422);
    expect(porCorreo.html).toContain('Ya existe una cuenta con ese correo');

    const porCelular = await nuevo().post('/registro', datosCliente({ correo: 'otra@ejemplo.com' }));
    expect(porCelular.estado).toBe(422);
    expect(porCelular.html).toContain('Ya existe una cuenta con ese celular');
  });

  it('con errores conserva los datos escritos pero nunca devuelve la contraseña', async () => {
    const respuesta = await nuevo().post('/registro', datosCliente({ nombres: 'Ana2', password: 'SecretoX99', confirmacion: 'SecretoX99' }));
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('solo letras');
    expect(respuesta.html).toContain('value="quispe mamani"');
    expect(respuesta.html).not.toContain('SecretoX99');
  });
});

describe('protecciones generales', () => {
  it('un formulario sin token CSRF se rechaza', async () => {
    const respuesta = await nuevo().post('/login', { correo: 'ana@ejemplo.com', password: 'Cancha2026' }, { csrf: false });
    expect(respuesta.estado).toBe(403);
    expect(respuesta.html).toContain('La página expiró');
  });

  it('un cuerpo de más de 10 KB se rechaza', async () => {
    const respuesta = await nuevo().post('/registro', datosCliente({ nombres: 'a'.repeat(20_000) }));
    expect(respuesta.estado).toBe(413);
  });

  it('envía cabeceras de seguridad y la cookie de sesión es httpOnly y sameSite=lax', async () => {
    const respuesta = await fetch(`${servidor.base}/login`);
    expect(respuesta.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(respuesta.headers.get('x-content-type-options')).toBe('nosniff');
    const cookie = respuesta.headers.getSetCookie().find((c) => c.startsWith('reservas.sid='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
  });

  it('la portada no crea sesión para quien solo mira', async () => {
    const respuesta = await fetch(`${servidor.base}/`);
    expect(respuesta.headers.getSetCookie()).toEqual([]);
  });
});

describe('inicio de sesión', () => {
  it('correo inexistente y contraseña errada muestran el mismo mensaje', async () => {
    const inexistente = await ingresar(nuevo(), 'nadie@ejemplo.com', 'Cancha2026');
    const errada = await ingresar(nuevo(), 'ana@ejemplo.com', 'Incorrecta1');
    expect(inexistente.estado).toBe(401);
    expect(errada.estado).toBe(401);
    expect(inexistente.html).toContain('Correo o contraseña incorrectos');
    expect(errada.html).toContain('Correo o contraseña incorrectos');
  });

  it('cambia el ID de sesión al ingresar (evita fijación de sesión)', async () => {
    const nav = nuevo();
    await nav.get('/login');
    const antes = nav.cookies.get('reservas.sid');
    await ingresar(nav, 'ana@ejemplo.com', 'Cancha2026');
    expect(nav.cookies.get('reservas.sid')).not.toBe(antes);
  });

  it('5 intentos fallidos bloquean la cuenta 15 minutos, incluso con la contraseña correcta', async () => {
    await nuevo().post('/registro', datosCliente({ celular: '955555555', correo: 'beto@ejemplo.com' }));
    await pool.query("UPDATE usuarios SET intentos_fallidos = 0 WHERE correo = 'beto@ejemplo.com'");
    for (let i = 0; i < 5; i += 1) {
      await ingresar(nuevo(), 'beto@ejemplo.com', 'Incorrecta1');
    }
    const { rows } = await pool.query(
      "SELECT bloqueado_hasta > now() + interval '14 minutes' AS bloqueado FROM usuarios WHERE correo = 'beto@ejemplo.com'",
    );
    expect(rows[0].bloqueado).toBe(true);

    const conCorrecta = await ingresar(nuevo(), 'beto@ejemplo.com', 'Cancha2026');
    expect(conCorrecta.estado).toBe(401);

    // Pasados los 15 minutos (se simula moviendo la hora del bloqueo) vuelve a funcionar.
    await pool.query("UPDATE usuarios SET bloqueado_hasta = now() - interval '1 second' WHERE correo = 'beto@ejemplo.com'");
    const despues = await ingresar(nuevo(), 'beto@ejemplo.com', 'Cancha2026');
    expect(despues.estado).toBe(302);
  });

  it('una cuenta desactivada no puede ingresar y pierde la sesión abierta', async () => {
    const nav = nuevo();
    await nav.post('/registro', datosCliente({ celular: '966666666', correo: 'caro@ejemplo.com' }));
    expect((await nav.get('/mis-reservas')).estado).toBe(200);

    await pool.query("UPDATE usuarios SET estado = 'INACTIVO' WHERE correo = 'caro@ejemplo.com'");
    expect((await nav.get('/mis-reservas')).estado).toBe(302);
    const intento = await ingresar(nuevo(), 'caro@ejemplo.com', 'Cancha2026');
    expect(intento.estado).toBe(403);
    expect(intento.html).toContain('desactivada');
  });
});

describe('acceso por rol', () => {
  it('un visitante es enviado al login y, al ingresar, vuelve a donde estaba', async () => {
    const nav = nuevo();
    const respuesta = await nav.get('/mis-reservas');
    expect(respuesta.estado).toBe(302);
    expect(respuesta.ubicacion).toBe('/login?siguiente=%2Fmis-reservas');

    const login = await ingresar(nav, 'ana@ejemplo.com', 'Cancha2026', '/mis-reservas');
    expect(login.ubicacion).toBe('/mis-reservas');
  });

  it('ignora un "siguiente" que apunte a otro sitio', async () => {
    const login = await ingresar(nuevo(), 'ana@ejemplo.com', 'Cancha2026', '//sitio-malicioso.com');
    expect(login.ubicacion).toBe('/');
  });

  it('un cliente no puede entrar al panel de administración', async () => {
    const nav = nuevo();
    await ingresar(nav, 'ana@ejemplo.com', 'Cancha2026');
    const panel = await nav.get('/admin');
    expect(panel.estado).toBe(403);
  });

  it('el dueño con contraseña temporal debe cambiarla antes de usar el panel', async () => {
    await crearUsuarioAdmin({
      nombres: 'Dueño', apellidos: 'Principal', celular: '900000000', correo: 'dueno@ejemplo.com',
      password: 'Temporal2026', rol: 'DUENO', debeCambiarPassword: true,
    });
    const nav = nuevo();
    const login = await ingresar(nav, 'dueno@ejemplo.com', 'Temporal2026');
    expect(login.ubicacion).toBe('/cambiar-password');
    expect((await nav.get('/admin')).ubicacion).toBe('/cambiar-password');

    const mismaClave = await nav.post('/cambiar-password', { actual: 'Temporal2026', password: 'Temporal2026', confirmacion: 'Temporal2026' });
    expect(mismaClave.estado).toBe(422);
    expect(mismaClave.html).toContain('distinta de la actual');

    const cambio = await nav.post('/cambiar-password', { actual: 'Temporal2026', password: 'NuevaClave2026', confirmacion: 'NuevaClave2026' });
    expect(cambio.ubicacion).toBe('/admin');
    const panel = await nav.get('/admin');
    expect(panel.estado).toBe(200);
    expect(panel.html).toContain('Panel de administración');

    const { rows } = await pool.query(
      "SELECT accion FROM bitacora WHERE accion IN ('CREAR_USUARIO_ADMIN', 'INICIO_SESION_ADMIN') ORDER BY id",
    );
    expect(rows.map((f) => f.accion)).toEqual(['CREAR_USUARIO_ADMIN', 'INICIO_SESION_ADMIN']);
  });

  it('el dueño que venía de una página de clientes entra a su panel, no a "Acceso no permitido"', async () => {
    const entrar = async (siguiente) => (await ingresar(nuevo(), 'dueno@ejemplo.com', 'NuevaClave2026', siguiente)).ubicacion;
    expect(await entrar('/mis-reservas')).toBe('/admin');
    expect(await entrar('/reservar?cancha=1&fecha=2030-01-10&inicio=20&horas=1')).toBe('/admin');
    expect(await entrar('/admin/pagos')).toBe('/admin/pagos');
  });

  it('cerrar sesión exige POST con CSRF y luego las páginas privadas piden login', async () => {
    const nav = nuevo();
    await ingresar(nav, 'ana@ejemplo.com', 'Cancha2026');
    const sinToken = await nav.post('/logout', {}, { csrf: false });
    expect(sinToken.estado).toBe(403);

    const salir = await nav.post('/logout', {}, { desde: '/' });
    expect(salir.ubicacion).toBe('/');
    expect((await nav.get('/mis-reservas')).estado).toBe(302);
  });
});
