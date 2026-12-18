// Límite de peticiones por IP en login y registro (frena ataques de fuerza bruta).
// Es adicional al bloqueo de 5 intentos por correo.
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

export const VENTANA_MS = 15 * 60 * 1000;

/**
 * @param {number} maximo  envíos de formulario permitidos por IP cada 15 minutos
 * (en las pruebas automáticas se sube a 10 000 para no frenarlas; la prueba del límite pasa su propio máximo).
 */
export function crearLimitador(maximo) {
  return rateLimit({
    windowMs: VENTANA_MS,
    limit: maximo,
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

const enPruebas = env.NODE_ENV === 'test';
export const limiteLogin = crearLimitador(enPruebas ? 10_000 : 20);
export const limiteRegistro = crearLimitador(enPruebas ? 10_000 : 10);
