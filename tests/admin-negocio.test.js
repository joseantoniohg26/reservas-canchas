// Fase 3: canchas, horarios, bloqueos y configuración (solo Dueño).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { reiniciarBD, pool } from './ayudantes/bd.js';
import { iniciarServidor, crearNavegador } from './ayudantes/navegador.js';
import { crearAdmin, crearCanchaDirecta, crearReservaDirecta } from './ayudantes/datos.js';
import { ahora } from '../src/config/tiempo.js';
import { eventos } from '../src/services/eventos.js';

let servidor;
let dueno;
let duenoId;
let encargado;
const avisos = [];
eventos.on('horario:actualizado', (cambio) => avisos.push(cambio));

// Fechas relativas a hoy (en Lima) para que la prueba sirva cualquier día.
const dentroDe = (dias) => ahora().plus({ days: dias });
const fechaA = dentroDe(3);
const fechaB = dentroDe(4);

async function ultimaBitacora(accion) {
  const { rows } = await pool.query('SELECT * FROM bitacora WHERE accion = $1 ORDER BY id DESC LIMIT 1', [accion]);
  return rows[0];
}

/** Arma el formulario de horarios con los valores actuales y los cambios pedidos por día. */
async function formularioHorarios(cambios = {}) {
  const { rows } = await pool.query('SELECT * FROM horarios_atencion ORDER BY dia_semana');
  const campos = {};
  for (const fila of rows) {
    const dia = { ...fila, ...cambios[fila.dia_semana] };
    if (dia.abierto) campos[`abierto_${dia.dia_semana}`] = 'on';
    campos[`apertura_${dia.dia_semana}`] = String(dia.apertura);
    campos[`cierre_${dia.dia_semana}`] = String(dia.cierre);
  }
  return campos;
}

beforeAll(async () => {
  await reiniciarBD();
  duenoId = (await crearAdmin({ rol: 'DUENO', correo: 'dueno@ejemplo.com', celular: '900000001' })).id;
  await crearAdmin({ rol: 'ENCARGADO', correo: 'encargado@ejemplo.com', celular: '900000002' });
  servidor = await iniciarServidor();
  dueno = crearNavegador(servidor.base);
  encargado = crearNavegador(servidor.base);
  await dueno.ingresar('dueno@ejemplo.com', 'Clave2026');
  await encargado.ingresar('encargado@ejemplo.com', 'Clave2026');
});

afterAll(async () => {
  await servidor.cerrar();
  await pool.end();
});

beforeEach(() => {
  avisos.length = 0;
});

describe('permisos', () => {
  it.each(['/admin/canchas', '/admin/horarios', '/admin/bloqueos', '/admin/configuracion'])(
    'el encargado recibe 403 en %s', async (ruta) => {
      expect((await encargado.get(ruta)).estado).toBe(403);
    },
  );

  it('el encargado tampoco puede crear una cancha enviando el formulario directamente', async () => {
    const respuesta = await encargado.post('/admin/canchas', { nombre: 'Pirata', tipo: 'VOLEY', precio_dia: '20', precio_noche: '20' }, { desde: '/admin' });
    expect(respuesta.estado).toBe(403);
    const { rows } = await pool.query("SELECT 1 FROM canchas WHERE nombre = 'Pirata'");
    expect(rows).toHaveLength(0);
  });

  it('un id que no es número responde 404', async () => {
    expect((await dueno.get('/admin/canchas/abc')).estado).toBe(404);
  });
});

describe('canchas', () => {
  it('el dueño crea una cancha y queda en la bitácora', async () => {
    const respuesta = await dueno.post('/admin/canchas', { nombre: ' Cancha 1 ', tipo: 'FUTBOL_5', precio_dia: '60', precio_noche: '80.5' });
    expect(respuesta.ubicacion).toBe('/admin/canchas');
    const { rows } = await pool.query("SELECT nombre, precio_dia, precio_noche, activa FROM canchas WHERE nombre = 'Cancha 1'");
    expect(rows[0]).toEqual({ nombre: 'Cancha 1', precio_dia: '60.00', precio_noche: '80.50', activa: true });
    expect((await ultimaBitacora('CREAR_CANCHA')).usuario_id).toBe(duenoId);
  });

  it('no permite otra cancha con el mismo nombre en distinta mayúscula', async () => {
    const respuesta = await dueno.post('/admin/canchas', { nombre: 'CANCHA 1', tipo: 'VOLEY', precio_dia: '30', precio_noche: '30' });
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('Ya existe una cancha con ese nombre');
  });

  it.each([
    ['1e6', '80', 'escribe un monto'],
    ['10.999', '80', 'escribe un monto'],
    ['1,000', '80', 'escribe un monto'],
    ['-5', '80', 'escribe un monto'],
    ['0', '80', 'entre S/ 10.00 y S/ 300.00'],
    ['90', '80', 'no puede ser menor que el diurno'],
  ])('rechaza precio diurno %s / nocturno %s', async (dia, noche, mensaje) => {
    const respuesta = await dueno.post('/admin/canchas', { nombre: 'Cancha Nueva', tipo: 'VOLEY', precio_dia: dia, precio_noche: noche });
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain(mensaje);
  });

  it('cambiar precios no altera las reservas existentes y registra antes/después', async () => {
    const cancha = await crearCanchaDirecta({ nombre: 'Cancha Precio', dia: '50.00', noche: '70.00' });
    const reservaId = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, fecha: fechaA.toISODate(), hora: 10, precio: '50.00' });

    const respuesta = await dueno.post(`/admin/canchas/${cancha.id}`, { nombre: 'Cancha Precio', tipo: 'FUTBOL_5', precio_dia: '55', precio_noche: '75' });
    expect(respuesta.ubicacion).toBe('/admin/canchas');

    const { rows } = await pool.query('SELECT precio_total FROM reservas WHERE id = $1', [reservaId]);
    expect(rows[0].precio_total).toBe('50.00');
    const registro = await ultimaBitacora('CAMBIO_PRECIO_CANCHA');
    expect(registro.detalle.antes.precio_dia).toBe('50.00');
    expect(registro.detalle.despues.precio_dia).toBe('55.00');
  });

  it('no se puede desactivar una cancha con reservas futuras activas; sin ellas sí', async () => {
    const cancha = await crearCanchaDirecta({ nombre: 'Cancha Ocupada' });
    const reservaId = await crearReservaDirecta({ canchaId: cancha.id, creadoPor: duenoId, fecha: fechaA.toISODate(), hora: 18 });

    const bloqueado = await dueno.post(`/admin/canchas/${cancha.id}/estado`, { accion: 'desactivar' }, { desde: '/admin/canchas' });
    expect(bloqueado.estado).toBe(409);
    expect(bloqueado.html).toContain(`Reserva #${reservaId}`);

    await pool.query("UPDATE reservas SET estado = 'CANCELADA_ADMIN' WHERE id = $1", [reservaId]);
    const ok = await dueno.post(`/admin/canchas/${cancha.id}/estado`, { accion: 'desactivar' }, { desde: '/admin/canchas' });
    expect(ok.ubicacion).toBe('/admin/canchas');
    const { rows } = await pool.query('SELECT activa FROM canchas WHERE id = $1', [cancha.id]);
    expect(rows[0].activa).toBe(false);
    expect(avisos).toContainEqual(expect.objectContaining({ canchaId: cancha.id, motivo: 'cancha-desactivada' }));
  });
});

describe('horario de atención', () => {
  let canchaId;
  beforeAll(async () => {
    canchaId = (await crearCanchaDirecta({ nombre: 'Cancha Horario' })).id;
    await crearReservaDirecta({ canchaId, creadoPor: duenoId, fecha: fechaA.toISODate(), hora: 20, horas: 2 }); // 20:00–22:00
  });

  it('no guarda un cierre que deja fuera una reserva futura y la muestra', async () => {
    const campos = await formularioHorarios({ [fechaA.weekday]: { cierre: 21 } });
    const respuesta = await dueno.post('/admin/horarios', campos);
    expect(respuesta.estado).toBe(409);
    expect(respuesta.html).toContain('quedarían fuera');
    expect(respuesta.html).toContain('Cancha Horario');
    const { rows } = await pool.query('SELECT cierre FROM horarios_atencion WHERE dia_semana = $1', [fechaA.weekday]);
    expect(rows[0].cierre).toBe(23);
  });

  it('tampoco permite cerrar ese día', async () => {
    const campos = await formularioHorarios({ [fechaA.weekday]: { abierto: false } });
    expect((await dueno.post('/admin/horarios', campos)).estado).toBe(409);
  });

  it('guarda cambios que no afectan reservas y los registra', async () => {
    const campos = await formularioHorarios({ [fechaA.weekday]: { cierre: 22 }, [fechaB.weekday]: { apertura: 9, cierre: 24 } });
    const respuesta = await dueno.post('/admin/horarios', campos);
    expect(respuesta.ubicacion).toBe('/admin/horarios');
    const { rows } = await pool.query('SELECT apertura, cierre FROM horarios_atencion WHERE dia_semana = $1', [fechaB.weekday]);
    expect(rows[0]).toEqual({ apertura: 9, cierre: 24 });
    expect(await ultimaBitacora('CAMBIO_HORARIOS')).toBeDefined();
    expect(avisos).toContainEqual(expect.objectContaining({ motivo: 'horario-cambiado' }));
  });

  it('rechaza apertura igual o posterior al cierre', async () => {
    const campos = await formularioHorarios({ 1: { apertura: 20, cierre: 20 } });
    const respuesta = await dueno.post('/admin/horarios', campos);
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('la apertura debe ser antes del cierre');
  });
});

describe('bloqueos', () => {
  let canchaId;
  let otraId;
  beforeAll(async () => {
    canchaId = (await crearCanchaDirecta({ nombre: 'Cancha Bloqueo' })).id;
    otraId = (await crearCanchaDirecta({ nombre: 'Cancha Libre' })).id;
    await crearReservaDirecta({ canchaId, creadoPor: duenoId, fecha: fechaB.toISODate(), hora: 15, estado: 'PENDIENTE_PAGO' });
  });

  const bloqueo = (extra) => ({
    cancha_id: String(canchaId), fecha_inicio: fechaB.toISODate(), hora_inicio: '14', fecha_fin: fechaB.toISODate(), hora_fin: '17',
    motivo: 'Mantenimiento del grass', ...extra,
  });

  it('no permite bloquear un horario pasado', async () => {
    const ayer = dentroDe(-1).toISODate();
    const respuesta = await dueno.post('/admin/bloqueos', bloqueo({ fecha_inicio: ayer, fecha_fin: ayer }));
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('ya pasó');
  });

  it('no crea el bloqueo si hay reservas activas en el rango y las lista', async () => {
    const respuesta = await dueno.post('/admin/bloqueos', bloqueo());
    expect(respuesta.estado).toBe(409);
    expect(respuesta.html).toContain('Cancha Bloqueo');
    const { rows } = await pool.query('SELECT count(*)::int AS total FROM bloqueos');
    expect(rows[0].total).toBe(0);
  });

  it('"Todas las canchas" también choca con la reserva de una sola', async () => {
    expect((await dueno.post('/admin/bloqueos', bloqueo({ cancha_id: 'todas' }))).estado).toBe(409);
  });

  it('crea un bloqueo sin conflictos, lo registra y avisa; luego se puede eliminar', async () => {
    const respuesta = await dueno.post('/admin/bloqueos', bloqueo({ cancha_id: String(otraId), hora_inicio: '18', hora_fin: '24', motivo: '  Evento privado  ' }));
    expect(respuesta.ubicacion).toBe('/admin/bloqueos');
    const { rows } = await pool.query('SELECT id, motivo, upper(rango) - lower(rango) AS duracion FROM bloqueos');
    expect(rows[0].motivo).toBe('Evento privado');
    expect(rows[0].duracion.hours).toBe(6);
    expect(avisos).toContainEqual(expect.objectContaining({ canchaId: otraId, motivo: 'bloqueo-creado' }));

    const lista = await dueno.get('/admin/bloqueos');
    expect(lista.html).toContain('Evento privado');
    expect(lista.html).toContain('18:00–24:00');

    const eliminar = await dueno.post(`/admin/bloqueos/${rows[0].id}/eliminar`, {}, { desde: '/admin/bloqueos' });
    expect(eliminar.ubicacion).toBe('/admin/bloqueos');
    expect((await pool.query('SELECT count(*)::int AS total FROM bloqueos')).rows[0].total).toBe(0);
    expect(await ultimaBitacora('ELIMINAR_BLOQUEO')).toBeDefined();
  });

  it('exige un motivo de al menos 5 caracteres', async () => {
    const respuesta = await dueno.post('/admin/bloqueos', bloqueo({ cancha_id: String(otraId), motivo: 'abc' }));
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain('al menos 5 caracteres');
  });
});

describe('configuración', () => {
  const valida = {
    nombre_complejo: "Complejo Deportivo D'Gol", direccion: 'Av. León Velarde 123, Puerto Maldonado', telefono: '982111222',
    exige_adelanto: 'on', porcentaje_adelanto: '30', yape_numero: '982111222', yape_titular: 'Jose Antonio Huaman',
    minutos_pago: '15', horas_devolucion: '24', horas_cancelacion: '3', dias_ventana: '10', hora_nocturna: '19',
  };

  it('guarda la configuración y registra solo lo que cambió', async () => {
    const respuesta = await dueno.post('/admin/configuracion', valida);
    expect(respuesta.ubicacion).toBe('/admin/configuracion');
    const { rows } = await pool.query('SELECT nombre_complejo, porcentaje_adelanto, hora_nocturna, exige_adelanto FROM configuracion');
    expect(rows[0]).toEqual({ nombre_complejo: "Complejo Deportivo D'Gol", porcentaje_adelanto: 30, hora_nocturna: 19, exige_adelanto: true });
    const registro = await ultimaBitacora('CAMBIO_CONFIGURACION');
    expect(registro.detalle.porcentaje_adelanto).toEqual({ antes: 50, despues: 30 });
    expect(registro.detalle).not.toHaveProperty('horas_devolucion');

    // El nombre nuevo aparece en toda la web.
    expect((await crearNavegador(servidor.base).get('/')).html).toContain('Complejo Deportivo D&#39;Gol');
  });

  it('desmarcar la casilla desactiva el adelanto', async () => {
    const { exige_adelanto, ...sinCasilla } = valida;
    expect((await dueno.post('/admin/configuracion', sinCasilla)).ubicacion).toBe('/admin/configuracion');
    const { rows } = await pool.query('SELECT exige_adelanto FROM configuracion');
    expect(rows[0].exige_adelanto).toBe(false);
  });

  it.each([
    ['porcentaje_adelanto', '10', 'entre 20 y 100'],
    ['porcentaje_adelanto', '50.5', 'número entero'],
    ['yape_numero', '812345678', 'empezar con 9'],
    ['yape_titular', 'Jose 2', 'solo admite letras'],
    ['minutos_pago', '5', 'entre 10 y 60'],
    ['dias_ventana', '31', 'entre 1 y 30'],
    ['hora_nocturna', '22', 'entre 16 y 21'],
    ['nombre_complejo', 'Complejo <b>', 'solo admite'],
  ])('rechaza %s = %s', async (campo, valor, mensaje) => {
    const respuesta = await dueno.post('/admin/configuracion', { ...valida, [campo]: valor });
    expect(respuesta.estado).toBe(422);
    expect(respuesta.html).toContain(mensaje);
  });
});

it('un precio diurno inválido no muestra además el error de "nocturno menor"', async () => {
  const respuesta = await dueno.post('/admin/canchas', { nombre: 'Cancha Rara', tipo: 'VOLEY', precio_dia: '1e6', precio_noche: '50' });
  expect(respuesta.estado).toBe(422);
  expect(respuesta.html).toContain('escribe un monto');
  expect(respuesta.html).not.toContain('no puede ser menor que el diurno');
});
