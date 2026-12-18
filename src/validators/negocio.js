// Reglas de los datos del negocio (sección 4 de la especificación).
import { z } from 'zod';
import { parsearFecha } from '../config/tiempo.js';
import { celular } from './usuarios.js';

const LETRAS = 'A-Za-zÁÉÍÓÚáéíóúÜüÑñ';

// ---------- Montos ----------
// Solo "60", "60.5" o "60.50": nada de 1e6, 1,000, negativos ni más de 2 decimales.
const REGEX_MONTO = /^\d{1,3}(\.\d{1,2})?$/;

/** "60.5" → 6050. Trabajar en céntimos enteros evita los errores de redondeo de float. */
export function aCentimos(texto) {
  const [enteros, decimales = ''] = texto.split('.');
  return Number(enteros) * 100 + Number(decimales.padEnd(2, '0'));
}

/** 6050 → "60.50" (el formato que guarda NUMERIC(8,2)). */
export function deCentimos(centimos) {
  return `${Math.floor(centimos / 100)}.${String(centimos % 100).padStart(2, '0')}`;
}

const esMontoValido = (valor) => typeof valor === 'string' && REGEX_MONTO.test(valor)
  && aCentimos(valor) >= 1000 && aCentimos(valor) <= 30000;

const monto = (campo) =>
  z.string({ error: `${campo} es obligatorio` })
    .trim()
    .regex(REGEX_MONTO, `${campo}: escribe un monto como 60 o 60.50 (máximo 2 decimales, sin comas)`)
    .transform(aCentimos)
    .refine((c) => c >= 1000 && c <= 30000, `${campo}: debe estar entre S/ 10.00 y S/ 300.00`)
    .transform(deCentimos);

// ---------- Números enteros de formularios ----------
export const entero = (campo, min, max) =>
  z.string({ error: `${campo} es obligatorio` })
    .trim()
    .regex(/^\d+$/, `${campo}: escribe un número entero`)
    .transform(Number)
    .refine((n) => n >= min && n <= max, `${campo}: debe estar entre ${min} y ${max}`);

/** Casilla de verificación: el navegador envía "on" si está marcada y nada si no. */
const casilla = z.string().default('off').transform((valor) => valor === 'on');

// ---------- Canchas ----------
export const TIPOS_CANCHA = { FUTBOL_5: 'Fútbol 5', FUTBOL_7: 'Fútbol 7', VOLEY: 'Vóley' };

export const canchaEsquema = z
  .object({
    nombre: z.string({ error: 'El nombre es obligatorio' })
      .trim()
      .min(3, 'El nombre debe tener al menos 3 caracteres')
      .max(40, 'El nombre puede tener como máximo 40 caracteres')
      .regex(new RegExp(`^[${LETRAS}0-9]+( [${LETRAS}0-9]+)*$`), 'El nombre solo admite letras, números y un espacio entre palabras'),
    tipo: z.enum(Object.keys(TIPOS_CANCHA), { error: 'Elige un tipo de cancha válido' }),
    precio_dia: monto('Precio diurno'),
    precio_noche: monto('Precio nocturno'),
  })
  // Solo se compara si ambos precios ya pasaron sus propias reglas (si no, ya tienen su mensaje).
  .refine((d) => !esMontoValido(d.precio_dia) || !esMontoValido(d.precio_noche)
    || aCentimos(d.precio_noche) >= aCentimos(d.precio_dia), {
    path: ['precio_noche'],
    message: 'El precio nocturno no puede ser menor que el diurno',
  });

// ---------- Configuración ----------
export const configuracionEsquema = z.object({
  nombre_complejo: z.string({ error: 'El nombre es obligatorio' })
    .trim()
    .min(3, 'El nombre debe tener al menos 3 caracteres')
    .max(60, 'El nombre puede tener como máximo 60 caracteres')
    .regex(new RegExp(`^[${LETRAS}0-9 .,'-]+$`), "El nombre solo admite letras, números, espacios y . , - '"),
  direccion: z.string({ error: 'La dirección es obligatoria' })
    .trim()
    .min(5, 'La dirección debe tener al menos 5 caracteres')
    .max(120, 'La dirección puede tener como máximo 120 caracteres'),
  telefono: celular,
  exige_adelanto: casilla,
  porcentaje_adelanto: entero('Porcentaje de adelanto', 20, 100),
  yape_numero: celular,
  yape_titular: z.string({ error: 'El titular es obligatorio' })
    .trim()
    .min(3, 'El titular debe tener al menos 3 caracteres')
    .max(60, 'El titular puede tener como máximo 60 caracteres')
    .regex(new RegExp(`^[${LETRAS}]+( [${LETRAS}]+)*$`), 'El titular solo admite letras y espacios'),
  minutos_pago: entero('Minutos para pagar', 10, 60),
  horas_devolucion: entero('Horas para cancelar con devolución', 1, 72),
  horas_cancelacion: entero('Horas mínimas para que el cliente cancele', 1, 24),
  dias_ventana: entero('Ventana de reserva', 1, 30),
  hora_nocturna: entero('Inicio de tarifa nocturna', 16, 21),
});

// ---------- Horario de atención (7 días) ----------
export const NOMBRES_DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

/**
 * El formulario envía abierto_1, apertura_1, cierre_1 … abierto_7, apertura_7, cierre_7.
 * Devuelve { dias: [{ dia_semana, abierto, apertura, cierre }] } o { errores }.
 */
export function validarHorarios(cuerpo) {
  const dias = [];
  const errores = {};
  for (let dia = 1; dia <= 7; dia += 1) {
    const nombreDia = NOMBRES_DIAS[dia - 1];
    const apertura = entero(`${nombreDia}, apertura`, 0, 23).safeParse(cuerpo[`apertura_${dia}`]);
    const cierre = entero(`${nombreDia}, cierre`, 1, 24).safeParse(cuerpo[`cierre_${dia}`]);
    const abierto = casilla.parse(cuerpo[`abierto_${dia}`]);
    if (!apertura.success || !cierre.success) {
      errores[`dia_${dia}`] = `${nombreDia}: elige horas en punto válidas`;
      continue;
    }
    if (apertura.data >= cierre.data) {
      errores[`dia_${dia}`] = `${nombreDia}: la apertura debe ser antes del cierre`;
      continue;
    }
    dias.push({ dia_semana: dia, abierto, apertura: apertura.data, cierre: cierre.data });
  }
  return Object.keys(errores).length ? { errores } : { dias };
}

// ---------- Bloqueos ----------
const fecha = (campo) =>
  z.string({ error: `${campo} es obligatoria` })
    .trim()
    .refine((texto) => parsearFecha(texto) !== null, `${campo}: elige una fecha válida`);

export const bloqueoEsquema = z
  .object({
    cancha_id: z.string({ error: 'Elige una cancha' }).regex(/^(todas|\d+)$/, 'Elige una cancha válida'),
    fecha_inicio: fecha('La fecha de inicio'),
    hora_inicio: entero('La hora de inicio', 0, 23),
    fecha_fin: fecha('La fecha de fin'),
    hora_fin: entero('La hora de fin', 1, 24),
    motivo: z.string({ error: 'El motivo es obligatorio' })
      .trim()
      .min(5, 'El motivo debe tener al menos 5 caracteres')
      .max(200, 'El motivo puede tener como máximo 200 caracteres'),
  })
  .transform((d) => ({
    canchaId: d.cancha_id === 'todas' ? null : Number(d.cancha_id),
    inicio: parsearFecha(d.fecha_inicio).plus({ hours: d.hora_inicio }),
    fin: parsearFecha(d.fecha_fin).plus({ hours: d.hora_fin }),
    motivo: d.motivo,
  }))
  .refine((d) => !d.inicio || !d.fin || d.inicio < d.fin, { path: ['hora_fin'], message: 'El fin debe ser después del inicio' });
