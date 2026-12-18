// Gestión de usuarios desde el panel (sección 3).
//  - Clientes: Encargado y Dueño pueden suspender, reactivar y darles una contraseña temporal.
//  - Encargados y Dueños: solo un Dueño los crea, desactiva, cambia de rol o les da contraseña temporal.
// Los usuarios administrativos nunca se borran: se desactivan y conservan su historial.
import { pool, enTransaccion } from '../db/pool.js';
import { cifrarPassword, generarPasswordTemporal } from './contrasenas.js';
import { registrarEnBitacora } from './bitacora.js';
import { crearUsuarioAdmin, ROLES_ADMIN } from './usuarios.js';
import { ErrorReserva } from './errores.js';

export class ErrorUsuario extends ErrorReserva {}

const COLUMNAS = `id, nombres, apellidos, celular, correo, rol, estado, debe_cambiar_password, inasistencias,
                  bloqueado_reservas_hasta, creado_en`;

export async function listarClientes(busqueda = '') {
  const texto = `%${busqueda.trim().toLowerCase()}%`;
  const { rows } = await pool.query(
    `SELECT ${COLUMNAS} FROM usuarios
     WHERE rol = 'CLIENTE' AND ($1 = '%%' OR lower(nombres || ' ' || apellidos) LIKE $1 OR celular LIKE $1 OR correo LIKE $1)
     ORDER BY creado_en DESC LIMIT 50`,
    [texto],
  );
  return rows;
}

export async function listarAdministradores() {
  const { rows } = await pool.query(
    `SELECT ${COLUMNAS} FROM usuarios WHERE rol <> 'CLIENTE' ORDER BY estado, rol DESC, nombres`,
  );
  return rows;
}

/**
 * Toma el candado de todos los Dueños activos y del usuario objetivo.
 * Así, si dos Dueños se desactivan mutuamente al mismo tiempo, el segundo ve el resultado del primero
 * y no puede quedar el complejo sin ningún Dueño.
 */
async function bloquearObjetivo(cliente, objetivoId) {
  await cliente.query("SELECT id FROM usuarios WHERE rol = 'DUENO' AND estado = 'ACTIVO' ORDER BY id FOR UPDATE");
  const { rows } = await cliente.query(`SELECT ${COLUMNAS} FROM usuarios WHERE id = $1 FOR UPDATE`, [objetivoId]);
  return rows[0] ?? null;
}

async function duenosActivos(cliente) {
  const { rows } = await cliente.query("SELECT count(*)::int AS total FROM usuarios WHERE rol = 'DUENO' AND estado = 'ACTIVO'");
  return rows[0].total;
}

/** Quién puede tocar a quién: nadie a sí mismo; a un admin, solo un Dueño. */
function verificarPermiso(actor, objetivo) {
  if (actor.id === objetivo.id) {
    throw new ErrorUsuario('No puedes hacer esto con tu propia cuenta.', 403);
  }
  if (ROLES_ADMIN.includes(objetivo.rol) && actor.rol !== 'DUENO') {
    throw new ErrorUsuario('Solo un Dueño puede gestionar a Encargados y Dueños.', 403);
  }
}

async function cambiar(actor, objetivoId, accion, aplicar) {
  return enTransaccion(async (cliente) => {
    const objetivo = await bloquearObjetivo(cliente, objetivoId);
    if (!objetivo) return null;
    verificarPermiso(actor, objetivo);
    const detalle = await aplicar(cliente, objetivo);
    await registrarEnBitacora({ usuarioId: actor.id, accion, entidad: 'usuarios', entidadId: objetivoId, detalle }, cliente);
    return { ...objetivo, ...detalle };
  });
}

/** Suspender un cliente (no puede reservar hasta que lo reactiven). */
export function suspenderCliente(actor, clienteId) {
  return cambiar(actor, clienteId, 'SUSPENDER_CLIENTE', async (cliente, objetivo) => {
    if (objetivo.rol !== 'CLIENTE') throw new ErrorUsuario('Esa cuenta no es de un cliente.');
    await cliente.query("UPDATE usuarios SET estado = 'SUSPENDIDO' WHERE id = $1", [clienteId]);
    return { estado: 'SUSPENDIDO' };
  });
}

/** Reactivar un cliente: vuelve a ACTIVO, sin inasistencias ni bloqueo por expiraciones. */
export function reactivarCliente(actor, clienteId) {
  return cambiar(actor, clienteId, 'REACTIVAR_CLIENTE', async (cliente, objetivo) => {
    if (objetivo.rol !== 'CLIENTE') throw new ErrorUsuario('Esa cuenta no es de un cliente.');
    await cliente.query(
      "UPDATE usuarios SET estado = 'ACTIVO', inasistencias = 0, bloqueado_reservas_hasta = NULL WHERE id = $1",
      [clienteId],
    );
    return { estado: 'ACTIVO' };
  });
}

/**
 * Genera una contraseña temporal. Se devuelve UNA vez para mostrarla en pantalla;
 * no se guarda en ningún lado salvo su hash, ni se escribe en la bitácora.
 */
export async function restablecerPassword(actor, objetivoId) {
  const temporal = generarPasswordTemporal();
  const hash = await cifrarPassword(temporal);
  const usuario = await cambiar(actor, objetivoId, 'RESTABLECER_PASSWORD', async (cliente) => {
    await cliente.query(
      `UPDATE usuarios SET password_hash = $2, debe_cambiar_password = true, intentos_fallidos = 0, bloqueado_hasta = NULL
       WHERE id = $1`,
      [objetivoId, hash],
    );
    return {};
  });
  return usuario ? { usuario, temporal } : null;
}

/** Desactivar o reactivar a un Encargado o Dueño (solo Dueño). Nunca al último Dueño activo. */
export function cambiarEstadoAdmin(actor, objetivoId, activar) {
  return cambiar(actor, objetivoId, activar ? 'REACTIVAR_ADMIN' : 'DESACTIVAR_ADMIN', async (cliente, objetivo) => {
    if (!ROLES_ADMIN.includes(objetivo.rol)) throw new ErrorUsuario('Esa cuenta no es administrativa.');
    if (!activar && objetivo.rol === 'DUENO' && objetivo.estado === 'ACTIVO' && (await duenosActivos(cliente)) <= 1) {
      throw new ErrorUsuario('No se puede desactivar al último Dueño activo.');
    }
    await cliente.query('UPDATE usuarios SET estado = $2 WHERE id = $1', [objetivoId, activar ? 'ACTIVO' : 'INACTIVO']);
    return { estado: activar ? 'ACTIVO' : 'INACTIVO' };
  });
}

/** Cambiar entre Encargado y Dueño (solo Dueño). Nunca quitarle el rol al último Dueño activo. */
export function cambiarRolAdmin(actor, objetivoId, rol) {
  return cambiar(actor, objetivoId, 'CAMBIAR_ROL', async (cliente, objetivo) => {
    if (!ROLES_ADMIN.includes(objetivo.rol) || !ROLES_ADMIN.includes(rol)) throw new ErrorUsuario('Rol inválido.');
    if (objetivo.rol === 'DUENO' && rol !== 'DUENO' && objetivo.estado === 'ACTIVO' && (await duenosActivos(cliente)) <= 1) {
      throw new ErrorUsuario('No se puede quitar el rol al último Dueño activo.');
    }
    await cliente.query('UPDATE usuarios SET rol = $2 WHERE id = $1', [objetivoId, rol]);
    return { rolAnterior: objetivo.rol, rol };
  });
}

/** Crear un Encargado o Dueño con contraseña temporal (deberá cambiarla al ingresar). */
export async function crearAdministrativo(actor, datos) {
  if (actor.rol !== 'DUENO') throw new ErrorUsuario('Solo un Dueño puede crear usuarios administrativos.', 403);
  const temporal = generarPasswordTemporal();
  const usuario = await crearUsuarioAdmin({ ...datos, password: temporal, debeCambiarPassword: true, creadoPor: actor.id });
  return { usuario, temporal };
}
