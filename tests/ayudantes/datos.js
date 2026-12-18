// Datos de prueba creados directamente en la base.
import { randomUUID } from 'node:crypto';
import { pool } from './bd.js';
import { momentoDeHora } from '../../src/config/tiempo.js';
import { crearUsuarioAdmin } from '../../src/services/usuarios.js';

export async function crearCanchaDirecta({ nombre = 'Cancha 1', tipo = 'FUTBOL_5', dia = '60.00', noche = '80.00' } = {}) {
  const { rows } = await pool.query(
    'INSERT INTO canchas (nombre, tipo, precio_dia, precio_noche) VALUES ($1, $2, $3, $4) RETURNING *',
    [nombre, tipo, dia, noche],
  );
  return rows[0];
}

export function crearAdmin({ rol = 'DUENO', correo, celular, password = 'Clave2026' }) {
  return crearUsuarioAdmin({
    nombres: rol === 'DUENO' ? 'Dueño' : 'Encargado', apellidos: 'Prueba', celular, correo, password, rol, debeCambiarPassword: false,
  });
}

/** Inserta una reserva sin pasar por el flujo de reserva (que llega en la Fase 5). */
export async function crearReservaDirecta({ canchaId, creadoPor, fecha, hora, horas = 1, estado = 'CONFIRMADA', precio = '100.00' }) {
  const inicio = momentoDeHora(fecha, hora);
  const fin = inicio.plus({ hours: horas });
  const { rows } = await pool.query(
    `INSERT INTO reservas (cancha_id, cliente_id, cliente_nombre, cliente_celular, rango, horas, precio_total,
                           monto_adelanto, estado, metodo_pago, expira_en, clave_idempotencia, creado_por)
     VALUES ($1, NULL, 'Cliente Prueba', '987000111', tstzrange($2::timestamptz, $3::timestamptz, '[)'), $4, $5,
             0, $6, 'EFECTIVO', CASE WHEN $6 = 'PENDIENTE_PAGO' THEN now() + interval '20 minutes' END, $7, $8)
     RETURNING id`,
    [canchaId, inicio.toISO(), fin.toISO(), horas, precio, estado, randomUUID(), creadoPor],
  );
  return rows[0].id;
}
