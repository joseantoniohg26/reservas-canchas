// Flujo de reserva del cliente: resumen → confirmar → mis reservas.
// Patrón POST → redirect → GET + clave de idempotencia: recargar o volver atrás nunca duplica.
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { requiereRol } from '../middlewares/autenticacion.js';
import { validar } from '../validators/comun.js';
import { resumenEsquema, confirmarEsquema, pagoEsquema } from '../validators/reservas.js';
import { registrarPago } from '../services/pagos.js';
import { obtenerDisponibilidad } from '../services/disponibilidad.js';
import {
  prepararReserva, crearReserva, listarReservasCliente, obtenerReservaCliente,
  cancelarReservaCliente, politicaCancelacion,
} from '../services/reservas.js';
import { obtenerConfiguracion } from '../services/configuracion.js';
import { ErrorReserva, ErrorPrecioCambiado } from '../services/errores.js';
import { NOMBRES_ESTADO, ESTADOS_ACTIVOS } from '../services/estados.js';
import { TIPOS_CANCHA } from '../validators/negocio.js';
import { fechasElegibles } from './canchas-publicas.js';

export const rutasReservas = Router();
const soloCliente = requiereRol('CLIENTE');
const idDeRuta = (texto) => (/^\d{1,12}$/.test(texto) ? Number(texto) : null);
const urlGrilla = (cancha, fecha) => `/canchas/${cancha}${fecha ? `?fecha=${fecha}` : ''}`;

/** ¿Cuántas horas seguidas (1 a 3) están libres desde `inicio`? Para ofrecer solo duraciones posibles. */
async function horasPosibles(canchaId, fecha, inicio) {
  const disponibilidad = await obtenerDisponibilidad(canchaId, fecha);
  const libres = new Set((disponibilidad?.bloques ?? []).filter((b) => b.estado === 'LIBRE').map((b) => b.hora));
  const posibles = [];
  for (let horas = 1; horas <= 3 && libres.has(inicio + horas - 1); horas += 1) posibles.push(horas);
  return posibles;
}

/**
 * Muestra el resumen. Si el horario ya no se puede reservar, vuelve a la grilla con el motivo.
 */
async function mostrarResumen(req, res, { params, estado = 200, errores = {}, alerta = null, clave = randomUUID() }) {
  const posibles = await horasPosibles(params.cancha, params.fecha, params.inicio);
  if (!posibles.length) {
    req.avisar('Ese horario ya no está libre. Elige otro.');
    return res.redirect(urlGrilla(params.cancha, params.fecha));
  }
  const horas = posibles.includes(params.horas) ? params.horas : posibles.at(-1);
  let datos;
  try {
    datos = await prepararReserva({ canchaId: params.cancha, fecha: params.fecha, inicio: params.inicio, horas });
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    req.avisar(error.message);
    return res.redirect(urlGrilla(params.cancha, params.fecha));
  }
  res.status(estado).render('reservas/resumen', {
    titulo: 'Confirmar reserva', ...datos, params: { ...params, horas }, posibles, tipos: TIPOS_CANCHA, errores, alerta, clave,
  });
}

rutasReservas.get('/reservar', soloCliente, async (req, res) => {
  const { datos, errores } = validar(resumenEsquema, req.query);
  if (errores) {
    req.avisar('Elige un horario en la grilla de la cancha.');
    return res.redirect('/canchas');
  }
  await mostrarResumen(req, res, { params: datos });
});

rutasReservas.post('/reservar', soloCliente, async (req, res, next) => {
  const { datos, errores } = validar(confirmarEsquema, req.body);
  if (errores) {
    const params = validar(resumenEsquema, req.body).datos;
    if (!params) return res.redirect('/canchas');
    return mostrarResumen(req, res, { params, estado: 422, errores, clave: req.body.clave });
  }
  try {
    const { id, repetida } = await crearReserva({
      usuarioId: req.usuario.id, canchaId: datos.cancha, fecha: datos.fecha, inicio: datos.inicio,
      horas: datos.horas, clave: datos.clave, totalVisto: datos.total_visto,
    });
    if (!repetida) req.avisar('¡Reserva creada!');
    return res.redirect(`/mis-reservas/${id}`);
  } catch (error) {
    if (error instanceof ErrorPrecioCambiado) {
      return mostrarResumen(req, res, { params: datos, estado: 409, alerta: error.message, clave: datos.clave });
    }
    if (!(error instanceof ErrorReserva)) throw error;
    if (error.estado === 404) return next();
    if (error.estado === 409) {
      // Alguien ganó el horario: se responde 409 y se muestra la grilla actualizada.
      const disponibilidad = await obtenerDisponibilidad(datos.cancha, datos.fecha);
      if (!disponibilidad || disponibilidad.fechaInvalida) return res.redirect('/canchas');
      return res.status(409).render('canchas/grilla', {
        titulo: disponibilidad.cancha.nombre, tipos: TIPOS_CANCHA, ...disponibilidad,
        fechas: fechasElegibles(disponibilidad.ventana), alerta: error.message,
      });
    }
    return mostrarResumen(req, res, { params: datos, estado: error.estado, alerta: error.message, clave: datos.clave });
  }
});

// ---------- Mis reservas ----------
rutasReservas.get('/mis-reservas', soloCliente, async (req, res) => {
  const reservas = await listarReservasCliente(req.usuario.id);
  const ahora = Date.now();
  res.render('reservas/lista', {
    titulo: 'Mis reservas',
    proximas: reservas.filter((r) => ESTADOS_ACTIVOS.includes(r.estado) && r.fin.getTime() > ahora).reverse(),
    anteriores: reservas.filter((r) => !(ESTADOS_ACTIVOS.includes(r.estado) && r.fin.getTime() > ahora)),
    nombresEstado: NOMBRES_ESTADO,
  });
});

/** Muestra el detalle de una reserva propia; `extra` lleva errores del formulario de pago. */
async function mostrarDetalle(req, res, next, estado = 200, extra = {}) {
  const id = idDeRuta(req.params.id);
  const reserva = id && await obtenerReservaCliente(id, req.usuario.id);
  if (!reserva) return next(); // ajena o inexistente: 404, sin revelar cuál de las dos
  const config = await obtenerConfiguracion();
  res.status(estado).render('reservas/detalle', {
    titulo: `Reserva #${reserva.id}`, reserva, config, nombresEstado: NOMBRES_ESTADO,
    politica: politicaCancelacion(reserva, config), tipos: TIPOS_CANCHA,
    vencida: reserva.estado === 'PENDIENTE_PAGO' && reserva.expira_en <= new Date(),
    errorPago: null, valorPago: '', ...extra,
  });
}

rutasReservas.get('/mis-reservas/:id', soloCliente, (req, res, next) => mostrarDetalle(req, res, next));

// El cliente registra el número de operación de su Yape → EN_VERIFICACION.
rutasReservas.post('/mis-reservas/:id/pago', soloCliente, async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  const { datos, errores } = validar(pagoEsquema, req.body);
  if (errores) {
    return mostrarDetalle(req, res, next, 422, { errorPago: errores.numero_operacion, valorPago: req.body.numero_operacion ?? '' });
  }
  try {
    const reserva = await registrarPago(id, req.usuario.id, datos.numero_operacion);
    if (!reserva) return next();
    req.avisar('¡Gracias! Registramos tu pago. El complejo lo verificará en breve.');
    res.redirect(`/mis-reservas/${id}`);
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    return mostrarDetalle(req, res, next, 422, { errorPago: error.message, valorPago: datos.numero_operacion });
  }
});

rutasReservas.post('/mis-reservas/:id/cancelar', soloCliente, async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  try {
    const cancelada = await cancelarReservaCliente(id, req.usuario.id);
    if (!cancelada) return next();
    req.avisar(cancelada.devolucion === 'PENDIENTE'
      ? 'Reserva cancelada. El complejo te devolverá el adelanto.'
      : 'Reserva cancelada.');
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    req.avisar(error.message);
  }
  res.redirect(`/mis-reservas/${id}`);
});
