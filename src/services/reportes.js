// Reportes del Dueño (sección 10). Todos los cálculos por mes en hora de Lima.
import { DateTime } from 'luxon';
import { pool } from '../db/pool.js';
import { ahora, ZONA } from '../config/tiempo.js';
import { aCentimos, deCentimos } from '../validators/negocio.js';

/** "2026-12" → { desde, hasta } (inicio de ese mes y del siguiente, en Lima); null si no es válido. */
export function rangoDelMes(texto) {
  const mes = /^\d{4}-\d{2}$/.test(texto ?? '') ? DateTime.fromFormat(texto, 'yyyy-MM', { zone: ZONA }) : null;
  if (!mes?.isValid || Math.abs(mes.year - ahora().year) > 1) return null;
  return { mes: mes.toFormat('yyyy-MM'), desde: mes.startOf('month'), hasta: mes.startOf('month').plus({ months: 1 }) };
}

/**
 * Ingresos del mes (decisión 7): adelantos que el negocio conservó (sin devolución) de reservas
 * confirmadas, no asistidas o canceladas, más el total de las completadas (pagaron el resto en el local).
 * Las reservas en verificación no cuentan hasta que se confirme el pago.
 */
async function ingresos(desde, hasta) {
  const { rows } = await pool.query(
    `SELECT
       coalesce(sum(precio_total) FILTER (WHERE estado = 'COMPLETADA'), 0)::text AS completadas,
       coalesce(sum(monto_adelanto) FILTER (
         WHERE estado IN ('CONFIRMADA', 'NO_ASISTIO', 'CANCELADA_CLIENTE', 'CANCELADA_ADMIN') AND devolucion = 'NO_APLICA'
       ), 0)::text AS adelantos,
       coalesce(sum(monto_adelanto) FILTER (WHERE devolucion = 'DEVUELTA'), 0)::text AS devueltos,
       coalesce(sum(monto_adelanto) FILTER (WHERE devolucion = 'PENDIENTE'), 0)::text AS por_devolver
     FROM reservas WHERE lower(rango) >= $1 AND lower(rango) < $2`,
    [desde.toISO(), hasta.toISO()],
  );
  const fila = rows[0];
  const formatear = (texto) => deCentimos(aCentimos(Number(texto).toFixed(2)));
  return {
    completadas: formatear(fila.completadas),
    adelantos: formatear(fila.adelantos),
    total: deCentimos(aCentimos(Number(fila.completadas).toFixed(2)) + aCentimos(Number(fila.adelantos).toFixed(2))),
    devueltos: formatear(fila.devueltos),
    porDevolver: formatear(fila.por_devolver),
  };
}

/** Reservas por día del mes, separadas en concretadas/vigentes y caídas. */
async function reservasPorDia(desde, hasta) {
  const { rows } = await pool.query(
    `SELECT to_char(lower(rango) AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS dia,
            count(*)::int AS total,
            count(*) FILTER (WHERE estado IN ('CONFIRMADA', 'COMPLETADA', 'PENDIENTE_PAGO', 'EN_VERIFICACION'))::int AS vigentes,
            count(*) FILTER (WHERE estado IN ('EXPIRADA', 'RECHAZADA', 'CANCELADA_CLIENTE', 'CANCELADA_ADMIN', 'NO_ASISTIO'))::int AS caidas
     FROM reservas WHERE lower(rango) >= $1 AND lower(rango) < $2
     GROUP BY 1 ORDER BY 1`,
    [desde.toISO(), hasta.toISO()],
  );
  return rows;
}

/**
 * Ocupación por cancha: horas reservadas (confirmadas, completadas o no asistidas)
 * sobre las horas que el complejo abre en el mes según el horario de atención actual.
 */
async function ocupacion(desde, hasta) {
  const horario = new Map((await pool.query('SELECT * FROM horarios_atencion')).rows.map((h) => [h.dia_semana, h]));
  let horasAbiertas = 0;
  for (let dia = desde; dia < hasta; dia = dia.plus({ days: 1 })) {
    const h = horario.get(dia.weekday);
    if (h.abierto) horasAbiertas += h.cierre - h.apertura;
  }
  const { rows } = await pool.query(
    `SELECT c.id, c.nombre, c.activa,
            coalesce(sum(r.horas) FILTER (WHERE r.estado IN ('CONFIRMADA', 'COMPLETADA', 'NO_ASISTIO')), 0)::int AS horas
     FROM canchas c
     LEFT JOIN reservas r ON r.cancha_id = c.id AND lower(r.rango) >= $1 AND lower(r.rango) < $2
     GROUP BY c.id ORDER BY c.nombre`,
    [desde.toISO(), hasta.toISO()],
  );
  return rows.map((c) => ({
    ...c, horasAbiertas, porcentaje: horasAbiertas ? Math.round((c.horas / horasAbiertas) * 1000) / 10 : 0,
  }));
}

export async function reporteDelMes(textoMes) {
  const rango = rangoDelMes(textoMes ?? ahora().toFormat('yyyy-MM'));
  if (!rango) return null;
  const [dinero, porDia, porCancha] = await Promise.all([
    ingresos(rango.desde, rango.hasta), reservasPorDia(rango.desde, rango.hasta), ocupacion(rango.desde, rango.hasta),
  ]);
  return { ...rango, ingresos: dinero, porDia, porCancha };
}

/** Bitácora (solo lectura), lo más reciente primero, en páginas de 50. */
export async function listarBitacora(pagina = 1) {
  const tamano = 50;
  const { rows } = await pool.query(
    `SELECT b.id, b.accion, b.entidad, b.entidad_id, b.detalle, b.creado_en,
            coalesce(u.nombres || ' ' || u.apellidos, 'Sistema') AS usuario, u.rol
     FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
     ORDER BY b.id DESC LIMIT $1 OFFSET $2`,
    [tamano + 1, (pagina - 1) * tamano],
  );
  return { registros: rows.slice(0, tamano), haySiguiente: rows.length > tamano, pagina };
}
