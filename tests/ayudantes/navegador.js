// Un "navegador" mínimo para las pruebas: guarda cookies y lee el token CSRF de los formularios.
import http from 'node:http';
import { Server } from 'socket.io';
import { crearApp } from '../../src/app.js';
import { crearMiddlewareSesion } from '../../src/middlewares/sesion.js';
import { configurarTiempoReal } from '../../src/sockets/index.js';

/** Arranca la app completa (HTTP + Socket.IO) en un puerto libre, igual que server.js. */
export async function iniciarServidor() {
  const sesion = crearMiddlewareSesion();
  const servidor = http.createServer(crearApp({ sesion }));
  const io = new Server(servidor);
  configurarTiempoReal(io, sesion);
  servidor.listen(0);
  await new Promise((resolver) => servidor.once('listening', resolver));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cerrar = () => new Promise((resolver) => {
    io.close();
    servidor.close(resolver);
  });
  return { base, cerrar, io };
}

export function crearNavegador(base) {
  const cookies = new Map();

  function guardarCookies(respuesta) {
    for (const linea of respuesta.headers.getSetCookie()) {
      const [par] = linea.split(';');
      const [nombre, ...valor] = par.split('=');
      cookies.set(nombre, valor.join('='));
    }
  }

  const cabeceraCookies = () => [...cookies].map(([n, v]) => `${n}=${v}`).join('; ');

  async function pedir(ruta, opciones = {}) {
    const respuesta = await fetch(base + ruta, {
      redirect: 'manual',
      ...opciones,
      headers: { cookie: cabeceraCookies(), ...opciones.headers },
    });
    guardarCookies(respuesta);
    const html = await respuesta.text();
    return { estado: respuesta.status, html, ubicacion: respuesta.headers.get('location') };
  }

  return {
    cookies,
    get: (ruta) => pedir(ruta),
    /** Inicia sesión llenando el formulario de /login. */
    ingresar(correo, password, siguiente) {
      const campos = { correo, password };
      if (siguiente) campos.siguiente = siguiente;
      return this.post('/login', campos, { desde: '/login' });
    },
    /** Envía un formulario como lo haría el navegador. Con `csrf: false` lo omite. */
    async post(ruta, campos, { csrf = true, desde = ruta } = {}) {
      const cuerpo = new URLSearchParams(campos);
      if (csrf) {
        const pagina = await pedir(desde);
        const token = pagina.html.match(/name="_csrf" value="([^"]+)"/)?.[1];
        if (token) cuerpo.set('_csrf', token);
      }
      return pedir(ruta, {
        method: 'POST',
        body: cuerpo,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      });
    },
  };
}
