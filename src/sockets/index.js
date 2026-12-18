// Tiempo real con Socket.IO (sección 15).
//
// Salas:
//   cancha:<id>:<fecha>  quienes miran esa grilla (cualquier visitante)
//   admin                Encargados y Dueños con sesión iniciada
//   usuario:<id>         cada cliente, para enterarse de cambios en SUS reservas
//
// El servidor ENVÍA el estado de la grilla ya calculado: el navegador solo lo dibuja
// y nunca decide qué está libre. Nunca se envían datos de quien reservó.
import { DateTime } from 'luxon';
import { ZONA } from '../config/tiempo.js';
import { eventos } from '../services/eventos.js';
import { obtenerDisponibilidad } from '../services/disponibilidad.js';
import { contarPagosPorVerificar } from '../services/pagos.js';
import { buscarUsuarioPorId, ROLES_ADMIN } from '../services/usuarios.js';

const PREFIJO = 'cancha:';
const salaDeGrilla = (canchaId, fecha) => `${PREFIJO}${canchaId}:${fecha}`;

/** Fechas (en Lima) que toca un rango [inicio, fin). */
function fechasDelRango(inicio, fin) {
  const fechas = new Set();
  let dia = DateTime.fromJSDate(new Date(inicio), { zone: ZONA }).startOf('day');
  const ultimo = DateTime.fromJSDate(new Date(fin), { zone: ZONA }).minus({ milliseconds: 1 });
  while (dia <= ultimo) {
    fechas.add(dia.toISODate());
    dia = dia.plus({ days: 1 });
  }
  return fechas;
}

/** Salas de grilla abiertas ahora mismo que se ven afectadas por un cambio. */
function salasAfectadas(io, { canchaId, inicio, fin }) {
  const fechas = inicio && fin ? fechasDelRango(inicio, fin) : null;
  const salas = [];
  for (const sala of io.of('/').adapter.rooms.keys()) {
    if (!sala.startsWith(PREFIJO)) continue;
    const [, id, fecha] = sala.split(':');
    if (canchaId !== null && Number(id) !== canchaId) continue;
    if (fechas && !fechas.has(fecha)) continue;
    salas.push({ sala, canchaId: Number(id), fecha });
  }
  return salas;
}

/** Calcula la grilla y la envía a todos los que la están mirando. */
async function enviarGrilla(io, { sala, canchaId, fecha }, motivo) {
  const disponibilidad = await obtenerDisponibilidad(canchaId, fecha);
  if (!disponibilidad) {
    io.to(sala).emit('horario:actualizado', { canchaId, fecha, motivo, inactiva: true });
    return;
  }
  if (disponibilidad.fechaInvalida) return; // la fecha ya salió de la ventana (por ejemplo, cambió el día)
  const { abierto, bloques } = disponibilidad;
  io.to(sala).emit('horario:actualizado', { canchaId, fecha, motivo, abierto, bloques });
}

async function enviarContadorPagos(io) {
  io.to('admin').emit('pagos:pendientes', { total: await contarPagosPorVerificar() });
}

/**
 * Conecta Socket.IO con la sesión de Express y con los avisos internos de los servicios.
 * @param {import('socket.io').Server} io
 * @param {Function} middlewareSesion  el mismo de Express, para saber quién es cada conexión
 */
export function configurarTiempoReal(io, middlewareSesion) {
  io.engine.use(middlewareSesion);

  io.on('connection', async (socket) => {
    // Quién es: se lee de la sesión (la cookie httpOnly viaja con la conexión), nunca del navegador.
    const usuarioId = socket.request.session?.usuarioId;
    if (usuarioId) {
      const usuario = await buscarUsuarioPorId(usuarioId).catch(() => null);
      if (usuario && usuario.estado !== 'INACTIVO') {
        socket.join(`usuario:${usuario.id}`);
        if (ROLES_ADMIN.includes(usuario.rol)) socket.join('admin');
      }
    }

    // El navegador pide mirar una grilla. Solo se aceptan nombres de sala válidos.
    socket.on('grilla:unirse', (datos) => {
      const canchaId = Number(datos?.canchaId);
      const fecha = String(datos?.fecha ?? '');
      if (!Number.isInteger(canchaId) || canchaId < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
      for (const sala of socket.rooms) {
        if (sala.startsWith(PREFIJO)) socket.leave(sala); // una grilla a la vez
      }
      socket.join(salaDeGrilla(canchaId, fecha));
    });
  });

  // Cada cambio de disponibilidad (reserva, expiración, cancelación, bloqueo, cancha…).
  eventos.on('horario:actualizado', (cambio) => {
    for (const afectada of salasAfectadas(io, cambio)) {
      enviarGrilla(io, afectada, cambio.motivo).catch((error) => {
        console.error('Tiempo real: no se pudo enviar la grilla:', error.message);
      });
    }
    if (cambio.motivo === 'reserva-creada') {
      io.to('admin').emit('reserva:nueva', { canchaId: cambio.canchaId });
    }
    if (['pago-confirmado', 'pago-rechazado'].includes(cambio.motivo)) {
      enviarContadorPagos(io).catch(() => {});
    }
  });

  eventos.on('pago:por-verificar', () => {
    enviarContadorPagos(io).catch(() => {});
  });

  // Cambios de estado de una reserva: solo le llegan a su dueño.
  eventos.on('reserva:actualizada', ({ reservaId, clienteId, estado }) => {
    if (clienteId) io.to(`usuario:${clienteId}`).emit('reserva:actualizada', { reservaId, estado });
  });
}
