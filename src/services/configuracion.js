// Configuración del negocio (tabla de una sola fila).
import { pool, enTransaccion } from '../db/pool.js';
import { registrarEnBitacora } from './bitacora.js';

const CAMPOS = [
  'nombre_complejo', 'direccion', 'telefono', 'exige_adelanto', 'porcentaje_adelanto', 'yape_numero',
  'yape_titular', 'minutos_pago', 'horas_devolucion', 'horas_cancelacion', 'dias_ventana', 'hora_nocturna',
];

export async function obtenerConfiguracion(db = pool) {
  const { rows } = await db.query('SELECT * FROM configuracion WHERE id = 1');
  return rows[0];
}

/** Guarda la configuración y deja en la bitácora solo los campos que cambiaron. */
export async function actualizarConfiguracion(datos, usuarioId) {
  return enTransaccion(async (cliente) => {
    const antes = (await cliente.query('SELECT * FROM configuracion WHERE id = 1 FOR UPDATE')).rows[0];
    const valores = CAMPOS.map((campo) => datos[campo]);
    const asignaciones = CAMPOS.map((campo, i) => `${campo} = $${i + 1}`).join(', ');
    const { rows } = await cliente.query(
      `UPDATE configuracion SET ${asignaciones}, actualizado_en = now() WHERE id = 1 RETURNING *`,
      valores,
    );
    const cambios = {};
    for (const campo of CAMPOS) {
      if (antes[campo] !== rows[0][campo]) {
        cambios[campo] = { antes: antes[campo], despues: rows[0][campo] };
      }
    }
    if (Object.keys(cambios).length) {
      await registrarEnBitacora({ usuarioId, accion: 'CAMBIO_CONFIGURACION', entidad: 'configuracion', entidadId: 1, detalle: cambios }, cliente);
    }
    return rows[0];
  });
}
