// Panel administrativo. Encargado y Dueño entran a /admin; canchas, horarios, bloqueos
// y configuración son solo del Dueño (el Encargado recibe 403 aunque escriba la URL).
import { Router } from 'express';
import { requiereRol } from '../middlewares/autenticacion.js';
import { validar } from '../validators/comun.js';
import {
  canchaEsquema, configuracionEsquema, bloqueoEsquema, validarHorarios, TIPOS_CANCHA, NOMBRES_DIAS,
} from '../validators/negocio.js';
import { listarCanchas, obtenerCancha, crearCancha, actualizarCancha, cambiarEstadoCancha } from '../services/canchas.js';
import { listarHorarios, guardarHorarios } from '../services/horarios.js';
import { listarBloqueosVigentes, crearBloqueo, eliminarBloqueo } from '../services/bloqueos.js';
import { obtenerConfiguracion, actualizarConfiguracion } from '../services/configuracion.js';
import { ErrorValidacion, ErrorConflicto, ErrorReserva } from '../services/errores.js';
import { listarPagosPorVerificar, contarPagosPorVerificar, confirmarPago, rechazarPago } from '../services/pagos.js';
import { motivoEsquema } from '../validators/reservas.js';
import { hoyISO } from '../config/tiempo.js';

export const rutasAdmin = Router();
const soloDueno = requiereRol('DUENO');

rutasAdmin.use('/admin', requiereRol('ENCARGADO', 'DUENO'));

// Contador de pagos por verificar en el menú del panel.
rutasAdmin.use('/admin', async (req, res, next) => {
  res.locals.pagosPendientes = await contarPagosPorVerificar();
  next();
});

/** Ids de la URL: solo dígitos. Cualquier otra cosa es "no encontrado". */
const idDeRuta = (texto) => (/^\d{1,12}$/.test(texto) ? Number(texto) : null);

/**
 * Ejecuta `accion` y traduce los errores de negocio a lo que la vista necesita:
 * { errores } para un campo, { conflicto } para una lista de reservas afectadas.
 */
async function intentar(accion) {
  try {
    return { resultado: await accion() };
  } catch (error) {
    if (error instanceof ErrorValidacion) return { errores: { [error.campo]: error.message } };
    if (error instanceof ErrorConflicto) return { conflicto: { mensaje: error.message, reservas: error.reservas } };
    throw error;
  }
}

rutasAdmin.get('/admin', (req, res) => {
  res.render('admin/inicio', { titulo: 'Panel', seccion: 'inicio' });
});

// ---------- Canchas ----------
async function vistaCanchas(res, estado, extra = {}) {
  res.status(estado).render('admin/canchas', {
    titulo: 'Canchas', seccion: 'canchas', tipos: TIPOS_CANCHA,
    canchas: await listarCanchas(), valores: {}, errores: {}, conflicto: null, ...extra,
  });
}

rutasAdmin.get('/admin/canchas', soloDueno, (req, res) => vistaCanchas(res, 200));

rutasAdmin.post('/admin/canchas', soloDueno, async (req, res) => {
  const { datos, errores } = validar(canchaEsquema, req.body);
  if (errores) return vistaCanchas(res, 422, { valores: req.body, errores });
  const r = await intentar(() => crearCancha(datos, req.usuario.id));
  if (r.errores) return vistaCanchas(res, 422, { valores: req.body, errores: r.errores });
  req.avisar(`Cancha "${r.resultado.nombre}" creada.`);
  res.redirect('/admin/canchas');
});

rutasAdmin.get('/admin/canchas/:id', soloDueno, async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  const cancha = id && await obtenerCancha(id);
  if (!cancha) return next();
  res.render('admin/cancha-editar', { titulo: 'Editar cancha', seccion: 'canchas', tipos: TIPOS_CANCHA, cancha, valores: cancha, errores: {} });
});

rutasAdmin.post('/admin/canchas/:id', soloDueno, async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  const cancha = id && await obtenerCancha(id);
  if (!cancha) return next();
  const vista = (errores) => res.status(422).render('admin/cancha-editar', {
    titulo: 'Editar cancha', seccion: 'canchas', tipos: TIPOS_CANCHA, cancha, valores: req.body, errores,
  });
  const { datos, errores } = validar(canchaEsquema, req.body);
  if (errores) return vista(errores);
  const r = await intentar(() => actualizarCancha(id, datos, req.usuario.id));
  if (r.errores) return vista(r.errores);
  req.avisar(`Cancha "${r.resultado.nombre}" actualizada. Las reservas ya hechas conservan su precio.`);
  res.redirect('/admin/canchas');
});

rutasAdmin.post('/admin/canchas/:id/estado', soloDueno, async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  const activar = req.body.accion === 'activar';
  const r = await intentar(() => cambiarEstadoCancha(id, activar, req.usuario.id));
  if (r.conflicto) return vistaCanchas(res, 409, { conflicto: r.conflicto });
  if (!r.resultado) return next();
  req.avisar(`Cancha "${r.resultado.nombre}" ${activar ? 'activada' : 'desactivada'}.`);
  res.redirect('/admin/canchas');
});

// ---------- Horario de atención ----------
async function vistaHorarios(res, estado, extra = {}) {
  res.status(estado).render('admin/horarios', {
    titulo: 'Horario de atención', seccion: 'horarios', nombresDias: NOMBRES_DIAS,
    horarios: await listarHorarios(), errores: {}, conflicto: null, ...extra,
  });
}

rutasAdmin.get('/admin/horarios', soloDueno, (req, res) => vistaHorarios(res, 200));

rutasAdmin.post('/admin/horarios', soloDueno, async (req, res) => {
  const { dias, errores } = validarHorarios(req.body);
  if (errores) return vistaHorarios(res, 422, { errores });
  const r = await intentar(() => guardarHorarios(dias, req.usuario.id));
  if (r.conflicto) return vistaHorarios(res, 409, { conflicto: r.conflicto, horarios: dias });
  req.avisar('Horario de atención guardado.');
  res.redirect('/admin/horarios');
});

// ---------- Bloqueos ----------
async function vistaBloqueos(res, estado, extra = {}) {
  const hoy = hoyISO();
  res.status(estado).render('admin/bloqueos', {
    titulo: 'Bloqueos', seccion: 'bloqueos',
    canchas: await listarCanchas(), bloqueos: await listarBloqueosVigentes(),
    valores: { fecha_inicio: hoy, fecha_fin: hoy }, errores: {}, conflicto: null, ...extra,
  });
}

rutasAdmin.get('/admin/bloqueos', soloDueno, (req, res) => vistaBloqueos(res, 200));

rutasAdmin.post('/admin/bloqueos', soloDueno, async (req, res) => {
  const { datos, errores } = validar(bloqueoEsquema, req.body);
  if (errores) return vistaBloqueos(res, 422, { valores: req.body, errores });
  const r = await intentar(() => crearBloqueo(datos, req.usuario.id));
  if (r.errores) return vistaBloqueos(res, 422, { valores: req.body, errores: r.errores });
  if (r.conflicto) return vistaBloqueos(res, 409, { valores: req.body, conflicto: r.conflicto });
  req.avisar('Bloqueo creado.');
  res.redirect('/admin/bloqueos');
});

rutasAdmin.post('/admin/bloqueos/:id/eliminar', soloDueno, async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  const eliminado = id && await eliminarBloqueo(id, req.usuario.id);
  if (!eliminado) return next();
  req.avisar('Bloqueo eliminado.');
  res.redirect('/admin/bloqueos');
});

// ---------- Configuración ----------
rutasAdmin.get('/admin/configuracion', soloDueno, async (req, res) => {
  res.render('admin/configuracion', { titulo: 'Configuración', seccion: 'configuracion', valores: await obtenerConfiguracion(), errores: {} });
});

rutasAdmin.post('/admin/configuracion', soloDueno, async (req, res) => {
  const { datos, errores } = validar(configuracionEsquema, req.body);
  if (errores) {
    return res.status(422).render('admin/configuracion', {
      titulo: 'Configuración', seccion: 'configuracion',
      valores: { ...req.body, exige_adelanto: req.body.exige_adelanto === 'on' }, errores,
    });
  }
  await actualizarConfiguracion(datos, req.usuario.id);
  req.avisar('Configuración guardada.');
  res.redirect('/admin/configuracion');
});

// ---------- Pagos por verificar (Encargado y Dueño) ----------
async function vistaPagos(res, estado, extra = {}) {
  res.status(estado).render('admin/pagos', {
    titulo: 'Pagos por verificar', seccion: 'pagos', pagos: await listarPagosPorVerificar(), errores: {}, ...extra,
  });
}

rutasAdmin.get('/admin/pagos', (req, res) => vistaPagos(res, 200));

rutasAdmin.post('/admin/pagos/:id/confirmar', async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  try {
    const reserva = await confirmarPago(id, req.usuario.id);
    if (!reserva) return next();
    req.avisar(`Pago de la reserva #${id} confirmado.`);
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    req.avisar(error.message);
  }
  res.redirect('/admin/pagos');
});

rutasAdmin.post('/admin/pagos/:id/rechazar', async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  const { datos, errores } = validar(motivoEsquema, req.body);
  if (errores) return vistaPagos(res, 422, { errores: { [id]: errores.motivo } });
  try {
    const reserva = await rechazarPago(id, req.usuario.id, datos.motivo);
    if (!reserva) return next();
    req.avisar(`Pago de la reserva #${id} rechazado. El horario quedó libre.`);
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    req.avisar(error.message);
  }
  res.redirect('/admin/pagos');
});
