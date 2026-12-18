// Protección CSRF: cada sesión tiene un token secreto que va oculto en cada formulario.
// Una página de otro sitio no puede leerlo, así que no puede falsificar el envío.
import { randomBytes, timingSafeEqual } from 'node:crypto';

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function obtenerTokenCsrf(req) {
  if (!req.session.csrf) {
    req.session.csrf = randomBytes(32).toString('hex');
  }
  return req.session.csrf;
}

function sonIguales(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function proteccionCsrf(req, res, next) {
  // Los formularios llaman a tokenCsrf(). Así solo se crea sesión a quien abre un formulario,
  // no a cada visitante de la portada.
  res.locals.tokenCsrf = () => obtenerTokenCsrf(req);

  if (METODOS_SEGUROS.has(req.method)) {
    return next();
  }
  const enviado = req.body?._csrf ?? req.get('x-csrf-token');
  if (sonIguales(enviado, req.session.csrf)) {
    return next();
  }
  // La sesión venció mientras el cliente confirmaba una reserva: lo mandamos a iniciar sesión
  // y, al volver, a la MISMA selección (sección 9). No se procesa nada del formulario.
  const seleccion = req.body ?? {};
  if (!req.session.usuarioId && req.path === '/reservar' && [seleccion.cancha, seleccion.fecha, seleccion.inicio].every((v) => /^[\d-]+$/.test(String(v ?? '')))) {
    const volver = `/reservar?cancha=${seleccion.cancha}&fecha=${seleccion.fecha}&inicio=${seleccion.inicio}&horas=${/^[1-3]$/.test(String(seleccion.horas)) ? seleccion.horas : 1}`;
    return res.redirect(`/login?siguiente=${encodeURIComponent(volver)}`);
  }
  res.status(403).render('error', {
    titulo: 'La página expiró',
    mensaje: 'Por seguridad no pudimos procesar el formulario. Vuelve a cargar la página e inténtalo de nuevo.',
  });
}
