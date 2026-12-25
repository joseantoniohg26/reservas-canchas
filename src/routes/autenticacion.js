// Registro, inicio y cierre de sesión, y cambio de contraseña.
// Patrón POST → redirect → GET: recargar la página no reenvía el formulario.
import { Router } from 'express';
import { validar } from '../validators/comun.js';
import { registroEsquema, loginEsquema, cambioPasswordEsquema } from '../validators/usuarios.js';
import {
  registrarCliente, verificarCredenciales, cambiarPassword, ErrorDuplicado, ROLES_ADMIN,
} from '../services/usuarios.js';
import { iniciarSesion, cerrarSesion } from '../middlewares/sesion.js';
import { requiereSesion, rutaSegura } from '../middlewares/autenticacion.js';
import { limiteLogin, limiteRegistro } from '../middlewares/limites.js';

export const rutasAutenticacion = Router();

const MENSAJE_LOGIN = 'Correo o contraseña incorrectos';

/** Nunca se devuelven contraseñas a la vista, ni siquiera para rellenar el formulario. */
function sinPasswords({ password, confirmacion, actual, ...resto } = {}) {
  return resto;
}

function destinoTrasLogin(usuario, siguiente) {
  if (usuario.debe_cambiar_password) return '/cambiar-password';
  const ruta = rutaSegura(siguiente);
  // El dueño y el encargado no pueden abrir las páginas del cliente (reservar, mis reservas): van a su panel.
  if (ROLES_ADMIN.includes(usuario.rol)) return ruta?.startsWith('/admin') ? ruta : '/admin';
  return ruta ?? '/';
}

// ---------- Registro (siempre crea un CLIENTE) ----------
rutasAutenticacion.get('/registro', (req, res) => {
  const siguiente = rutaSegura(req.query.siguiente);
  if (req.usuario) return res.redirect(siguiente ?? '/');
  res.render('registro', { titulo: 'Crear cuenta', valores: {}, errores: {}, siguiente });
});

rutasAutenticacion.post('/registro', limiteRegistro, async (req, res) => {
  // Adónde volver al terminar (por ejemplo, la hora que estaba reservando).
  const siguiente = rutaSegura(req.body.siguiente);
  if (req.usuario) return res.redirect(siguiente ?? '/');
  const { datos, errores } = validar(registroEsquema, req.body);
  if (errores) {
    return res.status(422).render('registro', { titulo: 'Crear cuenta', valores: sinPasswords(req.body), errores, siguiente });
  }
  try {
    const usuario = await registrarCliente(datos);
    await iniciarSesion(req, usuario);
    req.avisar(`¡Bienvenido, ${usuario.nombres}! Tu cuenta está lista.`);
    res.redirect(siguiente ?? '/');
  } catch (error) {
    if (error instanceof ErrorDuplicado) {
      return res.status(422).render('registro', {
        titulo: 'Crear cuenta',
        valores: sinPasswords(req.body),
        errores: { [error.campo]: error.message },
        siguiente,
      });
    }
    throw error;
  }
});

// ---------- Inicio de sesión ----------
rutasAutenticacion.get('/login', (req, res) => {
  if (req.usuario) return res.redirect(destinoTrasLogin(req.usuario, req.query.siguiente));
  res.render('login', { titulo: 'Ingresar', valores: {}, error: null, siguiente: rutaSegura(req.query.siguiente) });
});

rutasAutenticacion.post('/login', limiteLogin, async (req, res) => {
  const siguiente = rutaSegura(req.body.siguiente);
  const vista = (estado, error) => res.status(estado).render('login', {
    titulo: 'Ingresar', valores: { correo: req.body.correo ?? '' }, error, siguiente,
  });

  const { datos, errores } = validar(loginEsquema, req.body);
  if (errores) {
    return vista(422, Object.values(errores)[0]);
  }
  const resultado = await verificarCredenciales(datos.correo, datos.password);
  if (resultado.motivo === 'inactivo') {
    return vista(403, 'Tu cuenta está desactivada. Comunícate con el complejo.');
  }
  if (!resultado.usuario) {
    return vista(401, MENSAJE_LOGIN);
  }
  await iniciarSesion(req, resultado.usuario);
  req.avisar(`Hola, ${resultado.usuario.nombres}.`);
  res.redirect(destinoTrasLogin(resultado.usuario, siguiente));
});

// ---------- Cierre de sesión (POST con CSRF: un enlace externo no puede cerrarte la sesión) ----------
rutasAutenticacion.post('/logout', async (req, res) => {
  await cerrarSesion(req);
  res.clearCookie('reservas.sid');
  res.redirect('/');
});

// ---------- Cambio de contraseña (obligatorio si debe_cambiar_password) ----------
rutasAutenticacion.get('/cambiar-password', requiereSesion, (req, res) => {
  res.render('cambiar-password', { titulo: 'Cambiar contraseña', errores: {} });
});

rutasAutenticacion.post('/cambiar-password', requiereSesion, async (req, res) => {
  const vista = (estado, errores) => res.status(estado).render('cambiar-password', { titulo: 'Cambiar contraseña', errores });
  const { datos, errores } = validar(cambioPasswordEsquema(req.usuario.correo), req.body);
  if (errores) {
    return vista(422, errores);
  }
  const cambiada = await cambiarPassword(req.usuario.id, datos.actual, datos.password);
  if (!cambiada) {
    return vista(422, { actual: 'La contraseña actual no es correcta' });
  }
  req.avisar('Tu contraseña fue actualizada.');
  res.redirect(ROLES_ADMIN.includes(req.usuario.rol) ? '/admin' : '/');
});
