// Un "navegador" mínimo para las pruebas: guarda cookies y lee el token CSRF de los formularios.
import { crearApp } from '../../src/app.js';

export async function iniciarServidor() {
  const servidor = crearApp().listen(0);
  await new Promise((resolver) => servidor.once('listening', resolver));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cerrar = () => new Promise((resolver) => servidor.close(resolver));
  return { base, cerrar };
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
