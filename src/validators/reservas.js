// Datos que llegan del navegador al reservar. El precio NO se recibe: lo calcula el servidor.
// (total_visto es solo el total que el cliente vio, para avisarle si cambió.)
import { z } from 'zod';
import { entero } from './negocio.js';

const base = {
  cancha: z.string({ error: 'Falta la cancha' }).regex(/^\d{1,12}$/, 'Cancha inválida').transform(Number),
  fecha: z.string({ error: 'Falta la fecha' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida'),
  inicio: entero('La hora de inicio', 0, 23),
  horas: entero('La cantidad de horas', 1, 3),
};

export const resumenEsquema = z.object({ ...base, horas: base.horas.default('1') });

export const confirmarEsquema = z.object({
  ...base,
  clave: z.uuid({ error: 'Vuelve a cargar el resumen e inténtalo de nuevo' }),
  total_visto: z.string().regex(/^\d{1,4}\.\d{2}$/, 'Vuelve a cargar el resumen'),
  acepto: z.literal('on', { error: 'Debes aceptar las condiciones para reservar' }),
});

// Número de operación de Yape/Plin: solo dígitos, de 6 a 12 (decisión 1 del plan, hasta ver una captura real).
export const pagoEsquema = z.object({
  numero_operacion: z.string({ error: 'Escribe el número de operación' })
    .trim()
    .regex(/^\d{6,12}$/, 'El número de operación tiene solo dígitos (entre 6 y 12)'),
});

export const motivoEsquema = z.object({
  motivo: z.string({ error: 'Escribe el motivo' })
    .trim()
    .min(5, 'El motivo debe tener al menos 5 caracteres')
    .max(200, 'El motivo puede tener como máximo 200 caracteres'),
});
