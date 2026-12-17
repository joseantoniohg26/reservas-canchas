import { describe, it, expect } from 'vitest';
import { validar } from '../src/validators/comun.js';
import { registroEsquema } from '../src/validators/usuarios.js';

const base = {
  nombres: 'José Antonio',
  apellidos: 'Huamán García',
  celular: '987654321',
  correo: 'jose@ejemplo.com',
  password: 'Cancha2026',
  confirmacion: 'Cancha2026',
};
const probar = (cambios) => validar(registroEsquema, { ...base, ...cambios });

describe('registro: nombres y apellidos', () => {
  it('normaliza a mayúscula inicial y recorta espacios', () => {
    const { datos } = probar({ nombres: '  joSÉ antonio ', apellidos: 'ÑAHUI MUÑOZ' });
    expect(datos.nombres).toBe('José Antonio');
    expect(datos.apellidos).toBe('Ñahui Muñoz');
  });

  it.each([
    ['José2', 'números'],
    ['José!', 'símbolos'],
    ['José  Antonio', 'doble espacio'],
    ['José ⚽', 'emoji'],
    ['J', 'muy corto'],
    ['A'.repeat(51), 'muy largo'],
  ])('rechaza "%s" (%s)', (nombres) => {
    expect(probar({ nombres }).errores.nombres).toBeDefined();
  });
});

describe('registro: celular y correo', () => {
  it.each(['887654321', '98765432', '9876543210', '98765432a', '+51987654321'])('rechaza el celular %s', (celular) => {
    expect(probar({ celular }).errores.celular).toBeDefined();
  });

  it('guarda el correo en minúsculas', () => {
    expect(probar({ correo: ' Jose@Ejemplo.COM ' }).datos.correo).toBe('jose@ejemplo.com');
  });

  it.each(['jose', 'jose@', '@ejemplo.com', `${'a'.repeat(95)}@x.com`])('rechaza el correo %s', (correo) => {
    expect(probar({ correo }).errores.correo).toBeDefined();
  });
});

describe('registro: contraseña', () => {
  it.each([
    ['Corta1', '8 caracteres'],
    ['sinmayuscula1', 'mayúscula'],
    ['SINMINUSCULA1', 'minúscula'],
    ['SinNumeroAqui', 'número'],
    [`A1${'a'.repeat(63)}`, 'máximo 64'],
  ])('rechaza "%s" (falta: %s)', (password) => {
    expect(probar({ password, confirmacion: password }).errores.password).toBeDefined();
  });

  it('rechaza una contraseña igual al correo', () => {
    const { errores } = probar({ correo: 'Clave2026@x.pe', password: 'Clave2026@x.pe', confirmacion: 'Clave2026@x.pe' });
    expect(errores.password).toMatch(/igual a tu correo/);
  });

  it('exige que la confirmación coincida', () => {
    expect(probar({ confirmacion: 'Otra2026' }).errores.confirmacion).toMatch(/no coinciden/);
  });
});

it('ignora cualquier campo "rol" que envíe el navegador', () => {
  const { datos } = probar({ rol: 'DUENO' });
  expect(datos).not.toHaveProperty('rol');
});
