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

import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { ahora, ZONA, parsearFecha } from '../config/tiempo.js';
import { rutaSegura } from '../middlewares/autenticacion.js';
import { reservaManualEsquema } from '../validators/reservas.js';
import { nuevoAdminEsquema } from '../validators/usuarios.js';
import { ErrorDuplicado } from '../services/usuarios.js';
import { NOMBRES_ESTADO, ESTADOS_ACTIVOS } from '../services/estados.js';
import {
  reservasDelDia, marcarCompletada, marcarNoAsistio, cancelarPorAdmin, crearReservaManual,
  listarDevolucionesPendientes, marcarDevuelta, MINUTOS_PARA_NO_ASISTIO,
} from '../services/gestion-reservas.js';
import {
  listarClientes, listarAdministradores, suspenderCliente, reactivarCliente, restablecerPassword,
  cambiarEstadoAdmin, cambiarRolAdmin, crearAdministrativo,
} from '../services/gestion-usuarios.js';
import { reporteDelMes, listarBitacora } from '../services/reportes.js';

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

rutasAdmin.get('/admin', async (req, res) => {
  const activas = (await reservasDelDia(hoyISO())).filter((r) => ESTADOS_ACTIVOS.includes(r.estado) || r.estado === 'COMPLETADA');
  res.render('admin/inicio', {
    titulo: 'Panel', seccion: 'inicio', nombresEstado: NOMBRES_ESTADO, deHoy: activas.length,
    siguientes: activas.filter((r) => r.estado !== 'COMPLETADA' && r.fin > new Date()).sort((a, b) => a.inicio - b.inicio).slice(0, 4),
  });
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

// =====================================================================
// Fase 8: el día, reserva manual, devoluciones, usuarios, reportes y bitácora
// =====================================================================

/** Ejecuta una acción del panel; los errores de negocio se muestran como aviso y se vuelve a `volver`. */
async function accionPanel(req, res, next, volver, accion, mensajeExito) {
  try {
    const resultado = await accion();
    if (!resultado) return next();
    req.avisar(typeof mensajeExito === 'function' ? mensajeExito(resultado) : mensajeExito);
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    req.avisar(error.message);
  }
  res.redirect(rutaSegura(volver) ?? '/admin');
}

// ---------- Hoy (reservas de un día) ----------
rutasAdmin.get('/admin/hoy', async (req, res) => {
  const fecha = parsearFecha(String(req.query.fecha ?? '')) ? String(req.query.fecha) : ahora().toISODate();
  const momento = ahora();
  const reservas = (await reservasDelDia(fecha)).map((r) => {
    const minutos = momento.diff(DateTime.fromJSDate(r.inicio, { zone: ZONA }), 'minutes').minutes;
    return {
      ...r,
      puedeCompletar: r.estado === 'CONFIRMADA' && minutos >= 0,
      puedeNoAsistio: r.estado === 'CONFIRMADA' && minutos >= MINUTOS_PARA_NO_ASISTIO,
      puedeCancelar: ESTADOS_ACTIVOS.includes(r.estado),
    };
  });
  const dia = parsearFecha(fecha);
  res.render('admin/hoy', {
    titulo: 'Reservas del día', seccion: 'hoy', fecha, reservas, nombresEstado: NOMBRES_ESTADO,
    anterior: dia.minus({ days: 1 }).toISODate(), siguiente: dia.plus({ days: 1 }).toISODate(), esHoy: fecha === momento.toISODate(),
  });
});

rutasAdmin.post('/admin/reservas/:id/completar', (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  return accionPanel(req, res, next, req.body.volver, () => marcarCompletada(id, req.usuario.id), `Reserva #${id} completada.`);
});

rutasAdmin.post('/admin/reservas/:id/no-asistio', (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  return accionPanel(req, res, next, req.body.volver, () => marcarNoAsistio(id, req.usuario.id),
    (r) => `Reserva #${id}: no asistió.${r.suspendido ? ' El cliente llegó a 2 inasistencias y su cuenta quedó suspendida.' : ''}`);
});

rutasAdmin.post('/admin/reservas/:id/cancelar', (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  const { datos, errores } = validar(motivoEsquema, req.body);
  if (errores) {
    req.avisar(`Para cancelar la reserva #${id}: ${errores.motivo.toLowerCase()}.`);
    return res.redirect(rutaSegura(req.body.volver) ?? '/admin/hoy');
  }
  return accionPanel(req, res, next, req.body.volver, () => cancelarPorAdmin(id, req.usuario.id, datos.motivo),
    (r) => `Reserva #${id} cancelada.${r.devolucion === 'PENDIENTE' ? ' Quedó una devolución pendiente.' : ''}`);
});

// ---------- Reserva manual ----------
async function vistaReservaManual(res, estado, extra = {}) {
  res.status(estado).render('admin/reserva-manual', {
    titulo: 'Reserva manual', seccion: 'manual', canchas: await listarCanchas({ soloActivas: true }),
    valores: { fecha: ahora().toISODate(), horas: '1', metodo_pago: 'EFECTIVO' }, errores: {}, alerta: null, clave: randomUUID(), ...extra,
  });
}

rutasAdmin.get('/admin/reservas/nueva', (req, res) => vistaReservaManual(res, 200));

rutasAdmin.post('/admin/reservas', async (req, res) => {
  const { datos, errores } = validar(reservaManualEsquema, req.body);
  if (errores) return vistaReservaManual(res, 422, { valores: req.body, errores, clave: req.body.clave || randomUUID() });
  try {
    const { id } = await crearReservaManual({
      adminId: req.usuario.id, nombre: datos.nombre, celular: datos.celular, canchaId: datos.cancha, fecha: datos.fecha,
      inicio: datos.inicio, horas: datos.horas, metodoPago: datos.metodo_pago, numeroOperacion: datos.numero_operacion, clave: datos.clave,
    });
    req.avisar(`Reserva manual #${id} registrada y confirmada.`);
    res.redirect(`/admin/hoy?fecha=${datos.fecha}`);
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    return vistaReservaManual(res, error.estado === 409 ? 409 : 422, { valores: req.body, alerta: error.message, clave: datos.clave });
  }
});

// ---------- Devoluciones ----------
rutasAdmin.get('/admin/devoluciones', async (req, res) => {
  res.render('admin/devoluciones', { titulo: 'Devoluciones', seccion: 'devoluciones', devoluciones: await listarDevolucionesPendientes(), nombresEstado: NOMBRES_ESTADO });
});

rutasAdmin.post('/admin/devoluciones/:id', (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  return accionPanel(req, res, next, '/admin/devoluciones', () => marcarDevuelta(id, req.usuario.id), `Devolución de la reserva #${id} registrada.`);
});

// ---------- Usuarios ----------
async function vistaUsuarios(req, res, estado = 200, extra = {}) {
  const busqueda = String(req.query.q ?? '').slice(0, 60);
  res.status(estado).render('admin/usuarios', {
    titulo: 'Usuarios', seccion: 'usuarios', busqueda, clientes: await listarClientes(busqueda),
    administradores: req.usuario.rol === 'DUENO' ? await listarAdministradores() : [],
    valores: {}, errores: {}, ...extra,
  });
}

rutasAdmin.get('/admin/usuarios', (req, res) => vistaUsuarios(req, res));

/** Muestra la contraseña temporal UNA sola vez (no se guarda en la sesión ni en la bitácora). */
function mostrarTemporal(res, usuario, temporal) {
  res.set('Cache-Control', 'no-store');
  res.render('admin/password-temporal', { titulo: 'Contraseña temporal', seccion: 'usuarios', objetivo: usuario, temporal });
}

rutasAdmin.post('/admin/usuarios/:id/password', async (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  try {
    const resultado = await restablecerPassword(req.usuario, id);
    if (!resultado) return next();
    mostrarTemporal(res, resultado.usuario, resultado.temporal);
  } catch (error) {
    if (!(error instanceof ErrorReserva)) throw error;
    req.avisar(error.message);
    res.redirect('/admin/usuarios');
  }
});

rutasAdmin.post('/admin/usuarios/:id/suspender', (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  return accionPanel(req, res, next, '/admin/usuarios', () => suspenderCliente(req.usuario, id), 'Cliente suspendido: no podrá reservar.');
});

rutasAdmin.post('/admin/usuarios/:id/reactivar', (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  return accionPanel(req, res, next, '/admin/usuarios', () => reactivarCliente(req.usuario, id), 'Cliente reactivado.');
});

rutasAdmin.post('/admin/usuarios/:id/estado', soloDueno, (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  const activar = req.body.accion === 'activar';
  return accionPanel(req, res, next, '/admin/usuarios', () => cambiarEstadoAdmin(req.usuario, id, activar), activar ? 'Usuario reactivado.' : 'Usuario desactivado.');
});

rutasAdmin.post('/admin/usuarios/:id/rol', soloDueno, (req, res, next) => {
  const id = idDeRuta(req.params.id);
  if (!id) return next();
  return accionPanel(req, res, next, '/admin/usuarios', () => cambiarRolAdmin(req.usuario, id, req.body.rol), 'Rol actualizado.');
});

rutasAdmin.post('/admin/usuarios', soloDueno, async (req, res) => {
  const { datos, errores } = validar(nuevoAdminEsquema, req.body);
  if (errores) return vistaUsuarios(req, res, 422, { valores: req.body, errores });
  try {
    const { usuario, temporal } = await crearAdministrativo(req.usuario, datos);
    mostrarTemporal(res, usuario, temporal);
  } catch (error) {
    if (error instanceof ErrorDuplicado) return vistaUsuarios(req, res, 422, { valores: req.body, errores: { [error.campo]: error.message } });
    throw error;
  }
});

// ---------- Reportes y bitácora (solo Dueño) ----------
rutasAdmin.get('/admin/reportes', soloDueno, async (req, res) => {
  const reporte = await reporteDelMes(typeof req.query.mes === 'string' ? req.query.mes : undefined);
  if (!reporte) return res.redirect('/admin/reportes');
  res.render('admin/reportes', { titulo: 'Reportes', seccion: 'reportes', reporte });
});

rutasAdmin.get('/admin/bitacora', soloDueno, async (req, res) => {
  const pagina = /^\d{1,5}$/.test(String(req.query.pagina ?? '')) ? Math.max(1, Number(req.query.pagina)) : 1;
  res.render('admin/bitacora', { titulo: 'Bitácora', seccion: 'bitacora', ...(await listarBitacora(pagina)) });
});
