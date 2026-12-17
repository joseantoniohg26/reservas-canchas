-- 001: esquema completo del sistema (ver docs/PLAN.md, sección 4).
-- En Azure, BTREE_GIST debe estar permitido en el parámetro azure.extensions.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ───────── Usuarios ─────────
CREATE TABLE usuarios (
  id                        BIGSERIAL PRIMARY KEY,
  nombres                   VARCHAR(50)  NOT NULL,
  apellidos                 VARCHAR(50)  NOT NULL,
  celular                   CHAR(9)      NOT NULL UNIQUE CHECK (celular ~ '^9[0-9]{8}$'),
  correo                    VARCHAR(100) NOT NULL UNIQUE CHECK (correo = lower(correo)),
  password_hash             TEXT         NOT NULL,
  rol                       TEXT NOT NULL DEFAULT 'CLIENTE'
                              CHECK (rol IN ('CLIENTE', 'ENCARGADO', 'DUENO')),
  estado                    TEXT NOT NULL DEFAULT 'ACTIVO'
                              CHECK (estado IN ('ACTIVO', 'SUSPENDIDO', 'INACTIVO')),
  debe_cambiar_password     BOOLEAN  NOT NULL DEFAULT false,
  intentos_fallidos         SMALLINT NOT NULL DEFAULT 0,
  bloqueado_hasta           TIMESTAMPTZ,          -- bloqueo de login (5 intentos)
  bloqueado_reservas_hasta  TIMESTAMPTZ,          -- antiabuso (3 expiradas en 7 días)
  inasistencias             SMALLINT NOT NULL DEFAULT 0,
  creado_en                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Configuración (una sola fila) ─────────
CREATE TABLE configuracion (
  id                   SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nombre_complejo      VARCHAR(60)  NOT NULL,
  direccion            VARCHAR(120) NOT NULL,
  telefono             CHAR(9)      NOT NULL CHECK (telefono ~ '^9[0-9]{8}$'),
  exige_adelanto       BOOLEAN  NOT NULL DEFAULT true,
  porcentaje_adelanto  SMALLINT NOT NULL DEFAULT 50 CHECK (porcentaje_adelanto BETWEEN 20 AND 100),
  yape_numero          CHAR(9)  NOT NULL CHECK (yape_numero ~ '^9[0-9]{8}$'),
  yape_titular         VARCHAR(60) NOT NULL,
  minutos_pago         SMALLINT NOT NULL DEFAULT 20 CHECK (minutos_pago BETWEEN 10 AND 60),
  horas_devolucion     SMALLINT NOT NULL DEFAULT 24 CHECK (horas_devolucion BETWEEN 1 AND 72),
  horas_cancelacion    SMALLINT NOT NULL DEFAULT 3  CHECK (horas_cancelacion BETWEEN 1 AND 24),
  dias_ventana         SMALLINT NOT NULL DEFAULT 14 CHECK (dias_ventana BETWEEN 1 AND 30),
  hora_nocturna        SMALLINT NOT NULL DEFAULT 18 CHECK (hora_nocturna BETWEEN 16 AND 21),
  actualizado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────── Horario de atención (1 = lunes … 7 = domingo, igual que luxon) ─────────
CREATE TABLE horarios_atencion (
  dia_semana  SMALLINT PRIMARY KEY CHECK (dia_semana BETWEEN 1 AND 7),
  abierto     BOOLEAN  NOT NULL DEFAULT true,
  apertura    SMALLINT NOT NULL CHECK (apertura BETWEEN 0 AND 23),
  cierre      SMALLINT NOT NULL CHECK (cierre BETWEEN 1 AND 24),
  CHECK (apertura < cierre)
);

-- ───────── Canchas ─────────
CREATE TABLE canchas (
  id            BIGSERIAL PRIMARY KEY,
  nombre        VARCHAR(40) NOT NULL,
  tipo          TEXT NOT NULL CHECK (tipo IN ('FUTBOL_5', 'FUTBOL_7', 'VOLEY')),
  precio_dia    NUMERIC(8,2) NOT NULL CHECK (precio_dia   BETWEEN 10 AND 300),
  precio_noche  NUMERIC(8,2) NOT NULL CHECK (precio_noche BETWEEN 10 AND 300),
  activa        BOOLEAN NOT NULL DEFAULT true,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (precio_noche >= precio_dia)
);
CREATE UNIQUE INDEX canchas_nombre_unico ON canchas (lower(nombre));

-- ───────── Bloqueos ─────────
CREATE TABLE bloqueos (
  id          BIGSERIAL PRIMARY KEY,
  cancha_id   BIGINT REFERENCES canchas(id),        -- NULL = todas las canchas
  rango       TSTZRANGE NOT NULL
                CHECK (NOT isempty(rango) AND lower_inc(rango) AND NOT upper_inc(rango)),
  motivo      VARCHAR(200) NOT NULL CHECK (char_length(motivo) >= 5),
  creado_por  BIGINT NOT NULL REFERENCES usuarios(id),
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX bloqueos_rango_idx ON bloqueos USING gist (cancha_id, rango);

-- ───────── Reservas ─────────
CREATE TABLE reservas (
  id                  BIGSERIAL PRIMARY KEY,
  cancha_id           BIGINT NOT NULL REFERENCES canchas(id),
  cliente_id          BIGINT REFERENCES usuarios(id),         -- NULL en reserva manual sin cuenta
  cliente_nombre      VARCHAR(101) NOT NULL,
  cliente_celular     CHAR(9) NOT NULL CHECK (cliente_celular ~ '^9[0-9]{8}$'),
  rango               TSTZRANGE NOT NULL,                     -- [inicio, fin)
  horas               SMALLINT NOT NULL CHECK (horas BETWEEN 1 AND 3),
  precio_total        NUMERIC(8,2) NOT NULL CHECK (precio_total > 0),
  monto_adelanto      NUMERIC(8,2) NOT NULL DEFAULT 0
                        CHECK (monto_adelanto >= 0 AND monto_adelanto <= precio_total),
  estado              TEXT NOT NULL CHECK (estado IN (
                        'PENDIENTE_PAGO', 'EN_VERIFICACION', 'CONFIRMADA',
                        'EXPIRADA', 'RECHAZADA', 'COMPLETADA', 'NO_ASISTIO',
                        'CANCELADA_CLIENTE', 'CANCELADA_ADMIN')),
  numero_operacion    VARCHAR(20) UNIQUE CHECK (numero_operacion ~ '^[0-9]+$'),
  metodo_pago         TEXT NOT NULL CHECK (metodo_pago IN ('YAPE', 'EFECTIVO')),
  devolucion          TEXT NOT NULL DEFAULT 'NO_APLICA'
                        CHECK (devolucion IN ('NO_APLICA', 'PENDIENTE', 'DEVUELTA')),
  expira_en           TIMESTAMPTZ,
  motivo              VARCHAR(200),
  clave_idempotencia  UUID NOT NULL UNIQUE,
  creado_por          BIGINT NOT NULL REFERENCES usuarios(id),
  creado_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CHECK (lower_inc(rango) AND NOT upper_inc(rango)),
  CHECK (upper(rango) - lower(rango) = make_interval(hours => horas)),
  CHECK (estado <> 'PENDIENTE_PAGO' OR expira_en IS NOT NULL),

  -- Núcleo distribuido: dos reservas activas de la misma cancha nunca se cruzan
  CONSTRAINT reservas_sin_cruce EXCLUDE USING gist (cancha_id WITH =, rango WITH &&)
    WHERE (estado IN ('PENDIENTE_PAGO', 'EN_VERIFICACION', 'CONFIRMADA'))
);
-- La BD también garantiza "máximo 1 PENDIENTE_PAGO por cliente"
CREATE UNIQUE INDEX reservas_un_pendiente_por_cliente
  ON reservas (cliente_id) WHERE estado = 'PENDIENTE_PAGO';
CREATE INDEX reservas_cliente_idx ON reservas (cliente_id, estado);
CREATE INDEX reservas_expira_idx  ON reservas (expira_en) WHERE estado = 'PENDIENTE_PAGO';

-- ───────── Bitácora (solo inserción) ─────────
CREATE TABLE bitacora (
  id          BIGSERIAL PRIMARY KEY,
  usuario_id  BIGINT REFERENCES usuarios(id),     -- NULL = sistema o comando de emergencia
  accion      VARCHAR(60) NOT NULL,
  entidad     VARCHAR(40) NOT NULL,
  entidad_id  BIGINT,
  detalle     JSONB NOT NULL DEFAULT '{}',
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE FUNCTION bitacora_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La bitácora no se puede modificar ni borrar';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER bitacora_solo_insercion
  BEFORE UPDATE OR DELETE ON bitacora
  FOR EACH ROW EXECUTE FUNCTION bitacora_inmutable();

-- ───────── Sesiones (formato de connect-pg-simple) ─────────
CREATE TABLE sesiones (
  sid     VARCHAR NOT NULL PRIMARY KEY,
  sess    JSON NOT NULL,
  expire  TIMESTAMP(6) NOT NULL
);
CREATE INDEX sesiones_expire_idx ON sesiones (expire);
