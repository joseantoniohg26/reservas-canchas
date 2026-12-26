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

// Al tocar una hora en la grilla no viene la duración: se empieza en 1 hora.
// Va como número porque default() entrega el valor ya convertido, sin pasar por entero().
export const resumenEsquema = z.object({ ...base, horas: base.horas.default(1) });

export const confirmarEsquema = z.object({
  ...base,
  clave: z.uuid({ error: 'Vuelve a cargar el resumen e inténtalo de nuevo' }),
  total_visto: z.string().regex(/^\d{1,4}\.\d{2}$/, 'Vuelve a cargar el resumen'),
  // Cuánto paga ahora: solo la opción. El monto lo calcula el servidor.
  pago: z.enum(['ADELANTO', 'COMPLETO'], { error: 'Elige cuánto pagas ahora' }).default('ADELANTO'),
  acepto: z.literal('on', { error: 'Debes aceptar las condiciones para reservar' }),
});

// Número de operación de Yape/Plin: solo dígitos, de 6 a 12 (decisión 1 del plan, hasta ver una captura real).
export const pagoEsquema = z.object({
  numero_operacion: z.string({ error: 'Escribe el número de operación' })
    .trim()
    .regex(/^\d{6,12}$/, 'Escribe los números de tu operación. Son de 6 a 12, sin letras.'),
});

export const motivoEsquema = z.object({
  motivo: z.string({ error: 'Escribe el motivo' })
    .trim()
    .min(5, 'El motivo debe tener al menos 5 caracteres')
    .max(200, 'El motivo puede tener como máximo 200 caracteres'),
});

// Reserva manual del panel: cliente sin cuenta (nombre y celular).
const LETRAS = 'A-Za-zÁÉÍÓÚáéíóúÜüÑñ';
export const reservaManualEsquema = z
  .object({
    nombre: z.string({ error: 'Escribe el nombre del cliente' })
      .trim()
      .min(3, 'El nombre debe tener al menos 3 caracteres')
      .max(100, 'El nombre puede tener como máximo 100 caracteres')
      .regex(new RegExp(`^[${LETRAS}]+( [${LETRAS}]+)*$`), 'El nombre solo admite letras y un espacio entre palabras')
      .transform((t) => t.split(' ').map((p) => p.charAt(0).toLocaleUpperCase('es') + p.slice(1).toLocaleLowerCase('es')).join(' ')),
    celular: z.string({ error: 'Escribe el celular' }).trim().regex(/^9\d{8}$/, 'El celular debe tener 9 dígitos y empezar con 9'),
    cancha: base.cancha,
    fecha: base.fecha,
    inicio: base.inicio,
    horas: base.horas,
    metodo_pago: z.enum(['EFECTIVO', 'YAPE'], { error: 'Elige el método de pago' }),
    numero_operacion: z.string().trim().optional(),
    clave: z.uuid({ error: 'Vuelve a cargar el formulario' }),
  })
  .refine((d) => d.metodo_pago !== 'YAPE' || /^\d{6,12}$/.test(d.numero_operacion ?? ''), {
    path: ['numero_operacion'],
    message: 'Con Yape, escribe el número de operación (6 a 12 dígitos)',
  });
