// Reglas de negocio de usuarios: registro, inicio de sesión y cambio de contraseña.
import { pool, enTransaccion } from '../db/pool.js';
import { cifrarPassword, compararPassword, HASH_FICTICIO } from './contrasenas.js';
import { registrarEnBitacora } from './bitacora.js';

export const MAX_INTENTOS = 5;
export const MINUTOS_BLOQUEO = 15;
export const ROLES_ADMIN = ['ENCARGADO', 'DUENO'];

const COLUMNAS = `id, nombres, apellidos, celular, correo, rol, estado, debe_cambiar_password,
                  bloqueado_reservas_hasta, inasistencias, creado_en`;

export class ErrorDuplicado extends Error {
  constructor(campo, mensaje) {
    super(mensaje);
    this.campo = campo;
  }
}

/** Traduce el error de UNIQUE de PostgreSQL al campo del formulario. */
function traducirDuplicado(error) {
  if (error.code !== '23505') return error;
  if (error.constraint === 'usuarios_correo_key') {
    return new ErrorDuplicado('correo', 'Ya existe una cuenta con ese correo');
  }
  if (error.constraint === 'usuarios_celular_key') {
    return new ErrorDuplicado('celular', 'Ya existe una cuenta con ese celular');
  }
  return error;
}

export async function buscarUsuarioPorId(id, db = pool) {
  const { rows } = await db.query(`SELECT ${COLUMNAS} FROM usuarios WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Registro público: el rol es SIEMPRE 'CLIENTE'. Nunca se lee de lo que envía el navegador.
 */
export async function registrarCliente({ nombres, apellidos, celular, correo, password }) {
  const hash = await cifrarPassword(password);
  try {
    const { rows } = await pool.query(
      `INSERT INTO usuarios (nombres, apellidos, celular, correo, password_hash, rol)
       VALUES ($1, $2, $3, $4, $5, 'CLIENTE')
       RETURNING ${COLUMNAS}`,
      [nombres, apellidos, celular, correo, hash],
    );
    return rows[0];
  } catch (error) {
    throw traducirDuplicado(error);
  }
}

/**
 * Crea un usuario administrativo (DUENO o ENCARGADO). Lo usan el seed y, en la Fase 8, el panel.
 */
export async function crearUsuarioAdmin({ nombres, apellidos, celular, correo, password, rol, debeCambiarPassword, creadoPor = null }) {
  if (!ROLES_ADMIN.includes(rol)) {
    throw new Error(`Rol administrativo inválido: ${rol}`);
  }
  const hash = await cifrarPassword(password);
  try {
    return await enTransaccion(async (cliente) => {
      const { rows } = await cliente.query(
        `INSERT INTO usuarios (nombres, apellidos, celular, correo, password_hash, rol, debe_cambiar_password)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING ${COLUMNAS}`,
        [nombres, apellidos, celular, correo, hash, rol, debeCambiarPassword],
      );
      await registrarEnBitacora({
        usuarioId: creadoPor,
        accion: 'CREAR_USUARIO_ADMIN',
        entidad: 'usuarios',
        entidadId: rows[0].id,
        detalle: { rol, correo },
      }, cliente);
      return rows[0];
    });
  } catch (error) {
    throw traducirDuplicado(error);
  }
}

/**
 * Verifica correo y contraseña aplicando el bloqueo de 5 intentos / 15 minutos.
 * Devuelve { usuario } si es correcto, o { motivo } si no:
 *   - 'credenciales': correo o contraseña incorrectos, o cuenta bloqueada por intentos
 *     (se responde igual para no revelar si el correo existe)
 *   - 'inactivo': contraseña correcta pero la cuenta fue desactivada
 */
export async function verificarCredenciales(correo, password) {
  const { rows } = await pool.query(
    `SELECT id, password_hash, estado, (bloqueado_hasta IS NOT NULL AND bloqueado_hasta > now()) AS bloqueado
     FROM usuarios WHERE correo = $1`,
    [correo],
  );
  const fila = rows[0];

  if (!fila) {
    await compararPassword(password, HASH_FICTICIO);
    return { motivo: 'credenciales' };
  }

  // Mientras dure el bloqueo, ni siquiera la contraseña correcta permite entrar.
  if (fila.bloqueado) {
    await compararPassword(password, HASH_FICTICIO);
    return { motivo: 'credenciales' };
  }

  const correcta = await compararPassword(password, fila.password_hash);
  if (!correcta) {
    // Una sola sentencia: si llegan dos intentos a la vez, ninguno se pierde.
    await pool.query(
      `UPDATE usuarios
       SET intentos_fallidos = CASE WHEN intentos_fallidos + 1 >= $2 THEN 0 ELSE intentos_fallidos + 1 END,
           bloqueado_hasta   = CASE WHEN intentos_fallidos + 1 >= $2
                                    THEN now() + make_interval(mins => $3) ELSE bloqueado_hasta END
       WHERE id = $1`,
      [fila.id, MAX_INTENTOS, MINUTOS_BLOQUEO],
    );
    return { motivo: 'credenciales' };
  }

  if (fila.estado === 'INACTIVO') {
    return { motivo: 'inactivo' };
  }

  await pool.query('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1', [fila.id]);
  const usuario = await buscarUsuarioPorId(fila.id);

  if (ROLES_ADMIN.includes(usuario.rol)) {
    await registrarEnBitacora({ usuarioId: usuario.id, accion: 'INICIO_SESION_ADMIN', entidad: 'usuarios', entidadId: usuario.id });
  }
  return { usuario };
}

/**
 * Cambia la contraseña verificando la actual. Devuelve false si la actual no coincide.
 */
export async function cambiarPassword(usuarioId, actual, nueva) {
  const { rows } = await pool.query('SELECT password_hash FROM usuarios WHERE id = $1', [usuarioId]);
  if (!rows[0] || !(await compararPassword(actual, rows[0].password_hash))) {
    return false;
  }
  const hash = await cifrarPassword(nueva);
  await pool.query(
    'UPDATE usuarios SET password_hash = $2, debe_cambiar_password = false WHERE id = $1',
    [usuarioId, hash],
  );
  return true;
}
