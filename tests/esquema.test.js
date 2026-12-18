// Comprueba que las reglas más importantes las garantiza la propia base de datos,
// aunque el código de la aplicación tuviera un error.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { migrar } from '../src/db/migrar.js';
import { reiniciarBD, pool } from './ayudantes/bd.js';

let usuarioId;
let canchaId;

async function insertarReserva({ desde, hasta, estado = 'CONFIRMADA', cancha = canchaId, cliente = usuarioId }) {
  const horas = Number(hasta.slice(11, 13)) - Number(desde.slice(11, 13));
  return pool.query(
    `INSERT INTO reservas (cancha_id, cliente_id, cliente_nombre, cliente_celular, rango, horas,
                           precio_total, monto_adelanto, estado, metodo_pago, expira_en,
                           clave_idempotencia, creado_por)
     VALUES ($1, $2, 'Ana Prueba', '987654321', tstzrange($3, $4, '[)'), $5,
             100, 50, $6, 'YAPE', CASE WHEN $6 = 'PENDIENTE_PAGO' THEN now() + interval '20 minutes' END,
             $7, $2)
     RETURNING id`,
    [cancha, cliente, desde, hasta, horas, estado, randomUUID()],
  );
}

beforeAll(async () => {
  await reiniciarBD();
  const usuario = await pool.query(
    `INSERT INTO usuarios (nombres, apellidos, celular, correo, password_hash)
     VALUES ('Ana', 'Prueba', '987654321', 'ana@ejemplo.com', 'x') RETURNING id`,
  );
  usuarioId = usuario.rows[0].id;
  const cancha = await pool.query(
    `INSERT INTO canchas (nombre, tipo, precio_dia, precio_noche)
     VALUES ('Cancha 1', 'FUTBOL_5', 60, 80) RETURNING id`,
  );
  canchaId = cancha.rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

describe('migraciones', () => {
  it('volver a migrar no aplica nada de nuevo', async () => {
    expect(await migrar(pool, { silencioso: true })).toEqual([]);
  });

  it('crea la configuración inicial y los 7 días de atención', async () => {
    const config = await pool.query('SELECT minutos_pago, dias_ventana FROM configuracion');
    expect(config.rows).toEqual([{ minutos_pago: 20, dias_ventana: 14 }]);
    const dias = await pool.query('SELECT count(*)::int AS total FROM horarios_atencion');
    expect(dias.rows[0].total).toBe(7);
  });

  it('no permite una segunda fila de configuración', async () => {
    await expect(pool.query(
      `INSERT INTO configuracion (id, nombre_complejo, direccion, telefono, yape_numero, yape_titular)
       VALUES (2, 'Otro', 'Otra dirección', '911111111', '911111111', 'Otro Titular')`,
    )).rejects.toMatchObject({ code: '23514' });
  });
});

describe('restricción EXCLUDE: nunca dos reservas activas cruzadas', () => {
  it('rechaza una reserva que se cruza con otra activa (código 23P01)', async () => {
    await insertarReserva({ desde: '2030-01-10 18:00-05', hasta: '2030-01-10 20:00-05' });
    await expect(
      insertarReserva({ desde: '2030-01-10 19:00-05', hasta: '2030-01-10 20:00-05', estado: 'PENDIENTE_PAGO' }),
    ).rejects.toMatchObject({ code: '23P01' });
  });

  it('permite horas contiguas: [18,20) y [20,21) no se cruzan', async () => {
    await expect(
      insertarReserva({ desde: '2030-01-10 20:00-05', hasta: '2030-01-10 21:00-05', estado: 'PENDIENTE_PAGO' }),
    ).resolves.toBeDefined();
  });

  it('una reserva cancelada no ocupa el horario', async () => {
    await insertarReserva({ desde: '2030-01-11 18:00-05', hasta: '2030-01-11 19:00-05', estado: 'CANCELADA_CLIENTE' });
    await expect(
      insertarReserva({ desde: '2030-01-11 18:00-05', hasta: '2030-01-11 19:00-05' }),
    ).resolves.toBeDefined();
  });

  it('la misma hora en otra cancha sí se puede reservar', async () => {
    const otra = await pool.query(
      `INSERT INTO canchas (nombre, tipo, precio_dia, precio_noche) VALUES ('Cancha 2', 'VOLEY', 40, 50) RETURNING id`,
    );
    await expect(
      insertarReserva({ desde: '2030-01-10 18:00-05', hasta: '2030-01-10 19:00-05', cancha: otra.rows[0].id }),
    ).resolves.toBeDefined();
  });

  it('10 INSERT simultáneos directos a la base (sin la lógica de la app): solo 1 entra', async () => {
    const clientes = [];
    for (let i = 0; i < 10; i += 1) {
      const { rows } = await pool.query(
        `INSERT INTO usuarios (nombres, apellidos, celular, correo, password_hash) VALUES ('C', 'P', $1, $2, 'x') RETURNING id`,
        [`96${String(i).padStart(7, '0')}`, `carrera${i}@ejemplo.com`],
      );
      clientes.push(rows[0].id);
    }
    const resultados = await Promise.allSettled(clientes.map((cliente) => insertarReserva({
      desde: '2030-02-01 18:00-05', hasta: '2030-02-01 19:00-05', estado: 'PENDIENTE_PAGO', cliente,
    })));
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected').every((r) => r.reason.code === '23P01')).toBe(true);
  });

  it('un cliente no puede tener dos reservas PENDIENTE_PAGO a la vez', async () => {
    // Ya tiene una pendiente (la de 20:00 del primer día).
    await expect(
      insertarReserva({ desde: '2030-01-12 10:00-05', hasta: '2030-01-12 11:00-05', estado: 'PENDIENTE_PAGO' }),
    ).rejects.toMatchObject({ code: '23505' });
  });
});

describe('otras reglas en la base de datos', () => {
  it('rechaza un precio nocturno menor que el diurno', async () => {
    await expect(pool.query(
      `INSERT INTO canchas (nombre, tipo, precio_dia, precio_noche) VALUES ('Cancha 3', 'FUTBOL_7', 90, 80)`,
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('el nombre de cancha es único sin distinguir mayúsculas', async () => {
    await expect(pool.query(
      `INSERT INTO canchas (nombre, tipo, precio_dia, precio_noche) VALUES ('CANCHA 1', 'FUTBOL_5', 60, 80)`,
    )).rejects.toMatchObject({ code: '23505' });
  });

  it('la bitácora no se puede modificar ni borrar', async () => {
    const { rows } = await pool.query(
      `INSERT INTO bitacora (usuario_id, accion, entidad) VALUES ($1, 'PRUEBA', 'sistema') RETURNING id`,
      [usuarioId],
    );
    await expect(pool.query('UPDATE bitacora SET accion = $1 WHERE id = $2', ['CAMBIO', rows[0].id]))
      .rejects.toThrow('La bitácora no se puede modificar ni borrar');
    await expect(pool.query('DELETE FROM bitacora WHERE id = $1', [rows[0].id]))
      .rejects.toThrow('La bitácora no se puede modificar ni borrar');
  });
});
