// Sesiones guardadas en PostgreSQL (tabla `sesiones`), no en la memoria del servidor:
// sobreviven a reinicios y despliegues.
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { env, esProduccion } from '../config/env.js';
import { pool } from '../db/pool.js';

const PgStore = connectPgSimple(session);
export const DURACION_SESION_MS = 8 * 60 * 60 * 1000; // 8 horas

export function crearMiddlewareSesion() {
  return session({
    store: new PgStore({
      pool,
      tableName: 'sesiones',
      createTableIfMissing: false,
      // Borra sesiones vencidas cada 15 min (en las pruebas no, para no dejar timers abiertos).
      pruneSessionInterval: env.NODE_ENV === 'test' ? false : 15 * 60,
    }),
    name: 'reservas.sid',
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true, // JavaScript del navegador no puede leerla
      secure: esProduccion, // solo por HTTPS en producción
      sameSite: 'lax', // otro sitio no puede enviar formularios con tu sesión
      maxAge: DURACION_SESION_MS,
    },
  });
}

/** Cambia el ID de sesión (evita "fijación de sesión") y guarda el usuario. */
export function iniciarSesion(req, usuario) {
  return new Promise((resolver, rechazar) => {
    req.session.regenerate((error) => {
      if (error) return rechazar(error);
      req.session.usuarioId = usuario.id;
      req.session.save((errorGuardar) => (errorGuardar ? rechazar(errorGuardar) : resolver()));
    });
  });
}

export function cerrarSesion(req) {
  return new Promise((resolver, rechazar) => {
    req.session.destroy((error) => (error ? rechazar(error) : resolver()));
  });
}
