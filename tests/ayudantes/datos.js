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
export async function crearReservaDirecta({ canchaId, creadoPor, fecha, hora, horas = 1, estado = 'CONFIRMADA', precio = '100.00', clienteId = null, adelanto = '0.00', expiraEn = null }) {
  const inicio = momentoDeHora(fecha, hora);
  const fin = inicio.plus({ hours: horas });
  const { rows } = await pool.query(
    `INSERT INTO reservas (cancha_id, cliente_id, cliente_nombre, cliente_celular, rango, horas, precio_total,
                           monto_adelanto, estado, metodo_pago, expira_en, clave_idempotencia, creado_por)
     VALUES ($1, $9, 'Cliente Prueba', '987000111', tstzrange($2::timestamptz, $3::timestamptz, '[)'), $4, $5,
             $10, $6, 'EFECTIVO', CASE WHEN $6 = 'PENDIENTE_PAGO' THEN coalesce($11::timestamptz, now() + interval '20 minutes') END, $7, $8)
     RETURNING id`,
    [canchaId, inicio.toISO(), fin.toISO(), horas, precio, estado, randomUUID(), creadoPor, clienteId, adelanto, expiraEn],
  );
  return rows[0].id;
}

/** Cliente insertado directo (sin bcrypt): para pruebas que no necesitan iniciar sesión. */
export async function crearClienteDirecto(n, extra = {}) {
  const { rows } = await pool.query(
    `INSERT INTO usuarios (nombres, apellidos, celular, correo, password_hash, rol, estado, bloqueado_reservas_hasta)
     VALUES ('Cliente', 'Numero', $1, $2, 'x', 'CLIENTE', $3, $4) RETURNING *`,
    [`97${String(n).padStart(7, '0')}`, `cliente${n}@ejemplo.com`, extra.estado ?? 'ACTIVO', extra.bloqueadoHasta ?? null],
  );
  return rows[0];
}
