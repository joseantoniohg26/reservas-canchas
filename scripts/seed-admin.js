// Crea el primer Dueño con ADMIN_EMAIL y ADMIN_PASSWORD (variables de entorno).
// Uso: npm run seed:admin
// Si ya existe un usuario con ese correo, no cambia nada (se puede ejecutar varias veces).
import { z } from 'zod';
import { pool } from '../src/db/pool.js';
import { validar } from '../src/validators/comun.js';
import { nombre, celular, correo, password } from '../src/validators/usuarios.js';
import { crearUsuarioAdmin, ErrorDuplicado } from '../src/services/usuarios.js';

const esquema = z.object({
  ADMIN_EMAIL: correo,
  ADMIN_PASSWORD: password,
  ADMIN_NOMBRES: nombre('ADMIN_NOMBRES').default('Dueño'),
  ADMIN_APELLIDOS: nombre('ADMIN_APELLIDOS').default('Principal'),
  ADMIN_CELULAR: celular.default('900000000'),
});

async function principal() {
  const { datos, errores } = validar(esquema, process.env);
  if (errores) {
    console.error('No se creó el Dueño. Revisa las variables de entorno:');
    for (const [campo, mensaje] of Object.entries(errores)) {
      console.error(`  - ${campo}: ${mensaje}`);
    }
    return 1;
  }

  const existente = await pool.query('SELECT id, rol FROM usuarios WHERE correo = $1', [datos.ADMIN_EMAIL]);
  if (existente.rows[0]) {
    console.log(`Ya existe un usuario con ${datos.ADMIN_EMAIL} (rol ${existente.rows[0].rol}). No se cambió nada.`);
    return 0;
  }

  try {
    const dueno = await crearUsuarioAdmin({
      nombres: datos.ADMIN_NOMBRES,
      apellidos: datos.ADMIN_APELLIDOS,
      celular: datos.ADMIN_CELULAR,
      correo: datos.ADMIN_EMAIL,
      password: datos.ADMIN_PASSWORD,
      rol: 'DUENO',
      // La contraseña queda escrita en la configuración del servidor: se trata como temporal
      // y se exige cambiarla en el primer inicio de sesión.
      debeCambiarPassword: true,
    });
    console.log(`Dueño creado: ${dueno.correo} (id ${dueno.id}). Deberá cambiar su contraseña al ingresar.`);
    return 0;
  } catch (error) {
    if (error instanceof ErrorDuplicado) {
      console.error(`No se creó el Dueño: ${error.message}. Usa otro ADMIN_CELULAR.`);
      return 1;
    }
    throw error;
  }
}

const codigo = await principal().finally(() => pool.end());
process.exit(codigo);
