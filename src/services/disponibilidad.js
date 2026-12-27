// Disponibilidad = horario de atención del día − bloqueos − reservas activas − horas pasadas.
// (Sección 5 de la especificación.) El servidor calcula el estado de cada hora;
// el navegador solo lo dibuja y nunca decide qué está libre.
import { pool } from '../db/pool.js';
import { ahora as ahoraLima, parsearFecha } from '../config/tiempo.js';
import { ESTADOS_ACTIVOS } from './estados.js';
import { obtenerConfiguracion } from './configuracion.js';
import { obtenerCancha } from './canchas.js';

export const MINUTOS_ANTICIPACION = 30;

export const ESTADO_BLOQUE = {
  LIBRE: 'LIBRE', // verde
  EN_PROCESO: 'EN_PROCESO', // amarillo: pendiente de pago o en verificación
  OCUPADO: 'OCUPADO', // rojo: confirmada
  NO_DISPONIBLE: 'NO_DISPONIBLE', // gris: cerrado, bloqueado o pasado
};

const ms = (momento) => (momento instanceof Date ? momento.getTime() : momento.toMillis());
const seCruzan = (a, b) => ms(a.inicio) < ms(b.fin) && ms(b.inicio) < ms(a.fin);

/**
 * Rango de fechas que se puede consultar: de hoy a hoy + días de ventana (hora de Lima).
 */
export function ventanaDeFechas(diasVentana, ahora = ahoraLima()) {
  const hoy = ahora.startOf('day');
  return { desde: hoy, hasta: hoy.plus({ days: diasVentana }) };
}

/** Devuelve la fecha (DateTime al inicio del día) si es válida y está dentro de la ventana; si no, null. */
export function fechaDentroDeVentana(texto, diasVentana, ahora = ahoraLima()) {
  const dia = parsearFecha(texto, ahora);
  if (!dia) return null;
  const { desde, hasta } = ventanaDeFechas(diasVentana, ahora);
  return dia >= desde && dia <= hasta ? dia : null;
}

/**
 * Calcula los bloques de 1 hora de un día. Función pura: no consulta la base de datos.
 *
 * @param {object} p
 * @param {DateTime} p.dia             inicio del día en Lima
 * @param {object} p.horario           { abierto, apertura, cierre } de ese día de la semana
 * @param {Array}  p.bloqueos          [{ inicio, fin, motivo, cancha_id }] cancha_id null = todas las canchas
 * @param {Array}  p.reservas          [{ inicio, fin, estado }] solo activas
 * @param {object} p.cancha            { precio_dia, precio_noche }
 * @param {number} p.horaNocturna      hora desde la que se cobra tarifa nocturna
 * @param {DateTime} p.ahora           momento actual en Lima
 * @returns {{ abierto: boolean, bloques: Array, cierre?: { motivo: string, soloEstaCancha: boolean } }}
 */
export function calcularBloques({ dia, horario, bloqueos, reservas, cancha, horaNocturna, ahora }) {
  if (!horario.abierto) {
    return { abierto: false, bloques: [] };
  }
  const limite = ahora.plus({ minutes: MINUTOS_ANTICIPACION });
  const bloques = [];
  const causas = new Set(); // bloqueos que quitan alguna hora

  for (let hora = horario.apertura; hora < horario.cierre; hora += 1) {
    const bloque = { inicio: dia.plus({ hours: hora }), fin: dia.plus({ hours: hora + 1 }) };
    let estado = ESTADO_BLOQUE.LIBRE;
    let motivo = null;

    const reserva = reservas.find((r) => seCruzan(r, bloque));
    const bloqueosDeLaHora = bloqueos.filter((b) => seCruzan(b, bloque));
    if (bloque.inicio < limite) {
      // Ya empezó o falta menos de 30 minutos: no se puede reservar (Sección 5).
      estado = ESTADO_BLOQUE.NO_DISPONIBLE;
      motivo = 'pasado';
    } else if (reserva) {
      estado = reserva.estado === 'CONFIRMADA' ? ESTADO_BLOQUE.OCUPADO : ESTADO_BLOQUE.EN_PROCESO;
    } else if (bloqueosDeLaHora.length) {
      estado = ESTADO_BLOQUE.NO_DISPONIBLE;
      motivo = 'bloqueado';
      causas.add(bloqueosDeLaHora.find((b) => b.cancha_id === null) ?? bloqueosDeLaHora[0]);
    }

    bloques.push({
      hora,
      inicio: bloque.inicio.toISO(),
      fin: bloque.fin.toISO(),
      estado,
      motivo,
      nocturna: hora >= horaNocturna,
      precio: hora >= horaNocturna ? cancha.precio_noche : cancha.precio_dia,
    });
  }

  // Feriado, mantenimiento: si los bloqueos cubren todo lo que quedaba del día, no hay horas que mostrar, solo el motivo.
  const quedan = bloques.filter((b) => b.motivo !== 'pasado');
  if (quedan.length && quedan.every((b) => b.motivo === 'bloqueado')) {
    return {
      abierto: false,
      bloques: [],
      cierre: {
        motivo: [...new Set([...causas].map((b) => b.motivo))].join(' · '),
        soloEstaCancha: [...causas].some((b) => b.cancha_id !== null),
      },
    };
  }
  return { abierto: true, bloques };
}

/**
 * Disponibilidad de una cancha activa en una fecha, lista para mostrar.
 * Devuelve null si la cancha no existe o está inactiva, o { fechaInvalida: true } si la fecha
 * no es válida o está fuera de la ventana.
 * NUNCA incluye datos de quien reservó: solo el estado de cada hora.
 */
export async function obtenerDisponibilidad(canchaId, fechaTexto, db = pool) {
  const cancha = await obtenerCancha(canchaId, db);
  if (!cancha || !cancha.activa) return null;

  const config = await obtenerConfiguracion(db);
  const ahora = ahoraLima();
  const dia = fechaDentroDeVentana(fechaTexto, config.dias_ventana, ahora);
  if (!dia) return { cancha, fechaInvalida: true, ventana: ventanaDeFechas(config.dias_ventana, ahora) };

  const inicioDia = dia.toISO();
  const finDia = dia.plus({ days: 1 }).toISO();

  const horario = (await db.query(
    'SELECT abierto, apertura, cierre FROM horarios_atencion WHERE dia_semana = $1', [dia.weekday],
  )).rows[0];

  const bloqueos = (await db.query(
    `SELECT lower(rango) AS inicio, upper(rango) AS fin, motivo, cancha_id FROM bloqueos
     WHERE (cancha_id IS NULL OR cancha_id = $1) AND rango && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
    [canchaId, inicioDia, finDia],
  )).rows;

  const reservas = (await db.query(
    `SELECT lower(rango) AS inicio, upper(rango) AS fin, estado FROM reservas
     WHERE cancha_id = $1 AND estado = ANY($2) AND rango && tstzrange($3::timestamptz, $4::timestamptz, '[)')`,
    [canchaId, ESTADOS_ACTIVOS, inicioDia, finDia],
  )).rows;

  const { abierto, bloques, cierre } = calcularBloques({
    dia, horario, bloqueos, reservas, cancha, horaNocturna: config.hora_nocturna, ahora,
  });

  return {
    cancha,
    fecha: dia.toISODate(),
    abierto,
    cierre,
    bloques,
    ventana: ventanaDeFechas(config.dias_ventana, ahora),
  };
}
