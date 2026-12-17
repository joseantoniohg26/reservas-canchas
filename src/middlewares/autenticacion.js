// Quién es el usuario y qué puede hacer. Se consulta la BD en cada petición:
// si un admin desactiva una cuenta o cambia un rol, aplica al instante.
import { buscarUsuarioPorId, ROLES_ADMIN } from '../services/usuarios.js';
import { cerrarSesion } from './sesion.js';

export async function cargarUsuario(req, res, next) {
  try {
    res.locals.usuario = null;
    if (!req.session.usuarioId) {
      return next();
    }
    const usuario = await buscarUsuarioPorId(req.session.usuarioId);
    if (!usuario || usuario.estado === 'INACTIVO') {
      await cerrarSesion(req);
      return next();
    }
    req.usuario = usuario;
    res.locals.usuario = usuario;
    res.locals.esAdmin = ROLES_ADMIN.includes(usuario.rol);
    next();
  } catch (error) {
    next(error);
  }
}

/** Solo acepta rutas internas, para que `?siguiente=` no sirva para redirigir a otro sitio. */
export function rutaSegura(ruta) {
  return typeof ruta === 'string' && ruta.startsWith('/') && !ruta.startsWith('//') && !ruta.includes('\\')
    ? ruta
    : null;
}

export function requiereSesion(req, res, next) {
  if (req.usuario) {
    return next();
  }
  // Tras iniciar sesión vuelve a donde estaba (por ejemplo, la selección de horario).
  const siguiente = req.method === 'GET' ? req.originalUrl : '/';
  res.redirect(`/login?siguiente=${encodeURIComponent(siguiente)}`);
}

export function requiereRol(...roles) {
  return [
    requiereSesion,
    (req, res, next) => {
      if (roles.includes(req.usuario.rol)) {
        return next();
      }
      res.status(403).render('error', {
        titulo: 'Acceso no permitido',
        mensaje: 'Tu cuenta no tiene permiso para ver esta página.',
      });
    },
  ];
}

/** Mientras `debe_cambiar_password` sea verdadero, solo se permite cambiarla o salir. */
export function forzarCambioPassword(req, res, next) {
  const permitidas = ['/cambiar-password', '/logout'];
  if (req.usuario?.debe_cambiar_password && !permitidas.includes(req.path)) {
    return res.redirect('/cambiar-password');
  }
  next();
}
