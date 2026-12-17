// Límite de peticiones por IP en login y registro (frena ataques de fuerza bruta).
// Es adicional al bloqueo de 5 intentos por correo.
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

function limitador(maximo) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: env.NODE_ENV === 'test' ? 10_000 : maximo,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Solo cuentan los envíos de formulario, no abrir la página.
    skip: (req) => req.method === 'GET',
    handler: (req, res) => {
      res.status(429).render('error', {
        titulo: 'Demasiados intentos',
        mensaje: 'Hiciste muchos intentos seguidos desde esta conexión. Espera 15 minutos y vuelve a intentarlo.',
      });
    },
  });
}

export const limiteLogin = limitador(20);
export const limiteRegistro = limitador(10);
