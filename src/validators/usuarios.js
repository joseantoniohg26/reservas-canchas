// Reglas de los datos de usuario (sección 9 de la especificación).
// Se aplican SIEMPRE en el servidor; los atributos HTML del formulario son solo una ayuda.
import { z } from 'zod';

const LETRAS = 'A-Za-zÁÉÍÓÚáéíóúÜüÑñ';
const REGEX_NOMBRE = new RegExp(`^[${LETRAS}]+( [${LETRAS}]+)*$`);

/** "josé  ANTONIO" ya validado → "José Antonio". */
function mayusculaInicial(texto) {
  return texto
    .split(' ')
    .map((palabra) => palabra.charAt(0).toLocaleUpperCase('es') + palabra.slice(1).toLocaleLowerCase('es'))
    .join(' ');
}

const texto = (campo) => z.string({ error: `${campo} es obligatorio` });

export const nombre = (campo) =>
  texto(campo)
    .trim()
    .min(2, `Escribe tus ${campo.toLowerCase()}`)
    .max(50, `${campo}: máximo 50 caracteres`)
    .regex(REGEX_NOMBRE, `${campo}: solo letras, con un espacio entre palabras`)
    .transform(mayusculaInicial);

export const celular = texto('El celular')
  .trim()
  .regex(/^9\d{8}$/, 'El celular debe tener 9 dígitos y empezar con 9');

export const correo = texto('El correo')
  .trim()
  .toLowerCase()
  .max(100, 'El correo puede tener como máximo 100 caracteres')
  .pipe(z.email({ error: 'Escribe un correo válido' }));

export const password = texto('La contraseña')
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(64, 'La contraseña puede tener como máximo 64 caracteres')
  .regex(/[A-Z]/, 'La contraseña necesita al menos una mayúscula')
  .regex(/[a-z]/, 'La contraseña necesita al menos una minúscula')
  .regex(/\d/, 'La contraseña necesita al menos un número');

export const registroEsquema = z
  .object({
    nombres: nombre('Nombres'),
    apellidos: nombre('Apellidos'),
    celular,
    correo,
    password,
    confirmacion: z.string({ error: 'Confirma tu contraseña' }),
  })
  .refine((d) => d.password.toLowerCase() !== d.correo, {
    path: ['password'],
    message: 'La contraseña no puede ser igual a tu correo',
  })
  .refine((d) => d.password === d.confirmacion, {
    path: ['confirmacion'],
    message: 'Las contraseñas no coinciden',
  });

// En el login no se revelan las reglas: solo se exige que haya algo escrito.
export const loginEsquema = z.object({
  correo: z.string({ error: 'Escribe tu correo' }).trim().toLowerCase().min(1, 'Escribe tu correo').max(100),
  password: z.string({ error: 'Escribe tu contraseña' }).min(1, 'Escribe tu contraseña').max(64),
});

export const cambioPasswordEsquema = (correoActual) =>
  z
    .object({
      actual: z.string({ error: 'Escribe tu contraseña actual' }).min(1, 'Escribe tu contraseña actual'),
      password,
      confirmacion: z.string({ error: 'Confirma la nueva contraseña' }),
    })
    .refine((d) => d.password.toLowerCase() !== correoActual, {
      path: ['password'],
      message: 'La contraseña no puede ser igual a tu correo',
    })
    .refine((d) => d.password !== d.actual, {
      path: ['password'],
      message: 'La nueva contraseña debe ser distinta de la actual',
    })
    .refine((d) => d.password === d.confirmacion, {
      path: ['confirmacion'],
      message: 'Las contraseñas no coinciden',
    });

// Alta de un Encargado o Dueño por otro Dueño (la contraseña la genera el sistema).
export const nuevoAdminEsquema = z.object({
  nombres: nombre('Nombres'),
  apellidos: nombre('Apellidos'),
  celular,
  correo,
  rol: z.enum(['ENCARGADO', 'DUENO'], { error: 'Elige el rol' }),
});
