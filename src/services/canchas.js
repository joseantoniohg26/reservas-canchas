// Canchas: crear, editar precios y activar/desactivar. No se eliminan nunca.
import { pool, enTransaccion } from '../db/pool.js';
import { registrarEnBitacora } from './bitacora.js';
import { ErrorValidacion, ErrorConflicto } from './errores.js';
import { reservasActivasFuturas, bloquearCanchas } from './consultas-reservas.js';
import { avisarCambioHorario } from './eventos.js';

const COLUMNAS = 'id, nombre, tipo, precio_dia, precio_noche, activa';

function traducirNombreRepetido(error) {
  if (error.code === '23505' && error.constraint === 'canchas_nombre_unico') {
    return new ErrorValidacion('nombre', 'Ya existe una cancha con ese nombre');
  }
  return error;
}

export async function listarCanchas({ soloActivas = false } = {}, db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNAS} FROM canchas WHERE ($1 = false OR activa) ORDER BY nombre`,
    [soloActivas],
  );
  return rows;
}

export async function obtenerCancha(id, db = pool) {
  const { rows } = await db.query(`SELECT ${COLUMNAS} FROM canchas WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function crearCancha({ nombre, tipo, precio_dia, precio_noche }, usuarioId) {
  try {
    return await enTransaccion(async (cliente) => {
      const { rows } = await cliente.query(
        `INSERT INTO canchas (nombre, tipo, precio_dia, precio_noche) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNAS}`,
        [nombre, tipo, precio_dia, precio_noche],
      );
      await registrarEnBitacora({
        usuarioId, accion: 'CREAR_CANCHA', entidad: 'canchas', entidadId: rows[0].id, detalle: rows[0],
      }, cliente);
      return rows[0];
    });
  } catch (error) {
    throw traducirNombreRepetido(error);
  }
}

/**
 * Cambia nombre, tipo y precios. Las reservas ya hechas NO cambian: cada una guardó su precio.
 */
export async function actualizarCancha(id, { nombre, tipo, precio_dia, precio_noche }, usuarioId) {
  try {
    return await enTransaccion(async (cliente) => {
      const antes = (await cliente.query(`SELECT ${COLUMNAS} FROM canchas WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!antes) return null;
      const { rows } = await cliente.query(
        `UPDATE canchas SET nombre = $2, tipo = $3, precio_dia = $4, precio_noche = $5 WHERE id = $1 RETURNING ${COLUMNAS}`,
        [id, nombre, tipo, precio_dia, precio_noche],
      );
      const despues = rows[0];
      const cambioPrecio = antes.precio_dia !== despues.precio_dia || antes.precio_noche !== despues.precio_noche;
      await registrarEnBitacora({
        usuarioId,
        accion: cambioPrecio ? 'CAMBIO_PRECIO_CANCHA' : 'EDITAR_CANCHA',
        entidad: 'canchas',
        entidadId: id,
        detalle: { antes, despues },
      }, cliente);
      return despues;
    });
  } catch (error) {
    throw traducirNombreRepetido(error);
  }
}

/**
 * Activa o desactiva una cancha. No se puede desactivar si tiene reservas futuras activas.
 */
export async function cambiarEstadoCancha(id, activa, usuarioId) {
  const cancha = await enTransaccion(async (cliente) => {
    const [fila] = await bloquearCanchas(cliente, id);
    if (!fila) return null;
    if (!activa) {
      const pendientes = await reservasActivasFuturas(cliente, { canchaId: id });
      if (pendientes.length) {
        throw new ErrorConflicto(
          'No se puede desactivar: la cancha tiene reservas futuras activas. Cancélalas primero.',
          pendientes,
        );
      }
    }
    const { rows } = await cliente.query(`UPDATE canchas SET activa = $2 WHERE id = $1 RETURNING ${COLUMNAS}`, [id, activa]);
    await registrarEnBitacora({
      usuarioId, accion: activa ? 'ACTIVAR_CANCHA' : 'DESACTIVAR_CANCHA', entidad: 'canchas', entidadId: id,
    }, cliente);
    return rows[0];
  });
  if (cancha) {
    avisarCambioHorario({ canchaId: id, motivo: activa ? 'cancha-activada' : 'cancha-desactivada' });
  }
  return cancha;
}
