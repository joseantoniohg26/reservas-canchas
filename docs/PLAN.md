# Diseño y plan — Sistema de Reserva de Canchas Sintéticas

Proyecto: Sistemas Distribuidos, UNAMAD.
Las reglas del sistema están en [`ESPECIFICACION.md`](../ESPECIFICACION.md). Este documento explica cómo se construyó: arquitectura, fases, esquema de la base de datos, identidad visual y las decisiones que la especificación dejaba abiertas.

---

## 1. Programas para ejecutarlo en Windows

```powershell
winget install --id CoreyButler.NVMforWindows -e
# cerrar y volver a abrir PowerShell
nvm install 22
nvm use 22
node -v   # debe decir v22.x

winget install --id PostgreSQL.PostgreSQL.16 -e
# durante la instalación se define la contraseña del usuario "postgres"
# btree_gist viene incluido en el instalador de Windows
```

Los pasos para arrancarlo están en el [`README`](../README.md). Para AWS no hace falta instalar nada: todo se hace desde la consola web, y al servidor se entra desde el navegador con **EC2 Instance Connect**.

---

## 2. Arquitectura

```
 Celular 1 ─┐                     AWS · EC2 t3.micro (Ubuntu, 1 instancia, IP fija)
 Celular 2 ─┼── HTTPS + WebSocket ─►  Caddy (certificado HTTPS automático)
 Laptop   ──┘   canchas-pem.duckdns.org  │
                                         ▼
                                      Node 22: Express + EJS + Socket.IO + job cada 60 s
                                         │  consultas parametrizadas (pg) por TLS
                                         ▼
                                  AWS · RDS for PostgreSQL (red privada, sin acceso público)
                                         · EXCLUDE (btree_gist) = nunca dos reservas cruzadas
                                         · sesiones (connect-pg-simple)
 GitHub (push a main) ── GitHub Actions: pruebas → SSH al EC2 → actualizar y reiniciar
```

Ideas principales:
- **La base de datos decide**, no el servidor ni el navegador: la restricción `EXCLUDE` hace imposible el cruce aunque lleguen 10 peticiones a la vez o haya varias instancias.
- **El servidor difunde**: después del `COMMIT` recalcula la grilla y emite `horario:actualizado` a la sala `cancha:<id>:<fecha>`; todos los dispositivos que miran esa grilla se actualizan.
- **Hora de Lima siempre**: el servidor en AWS corre en UTC; toda la lógica usa `luxon` con `America/Lima` y la BD guarda `timestamptz`.

---

## 3. Fases

Cada fase terminó con algo que se prueba en el navegador y un commit.

### F1 — Base del proyecto, conexión a BD y migraciones ✅
- Estructura de carpetas de la sección 17 de la especificación, `package.json`, scripts `dev`, `start`, `migrate`, `test`.
- `src/config`: lectura y validación de variables de entorno con zod (si falta `DATABASE_URL` la app no arranca y lo dice claro); utilidades de fecha en `America/Lima`.
- `src/db`: pool de `pg` (SSL en producción), ejecutor de migraciones (archivos `NNN_nombre.sql` + tabla `schema_migrations`), `001_esquema.sql` con el esquema de la sección 4.
- Layout EJS base con la identidad visual (sección 5) y fuentes servidas desde el propio servidor.
- Ruta `/salud` que consulta la BD.
- **Prueba:** abrir `/salud` → `{ ok: true, bd: "conectada", hora_lima: "…" }`; `npm run migrate` dos veces no falla.
- **Commit:** `F1: base del proyecto, conexión a BD y migraciones`

### F2 — Registro, login, roles y seed del dueño ✅
- `helmet` + CSP, límite de cuerpo, `express-session` + `connect-pg-simple` (cookie `httpOnly`, `secure` en producción, `sameSite=lax`, 8 h), CSRF por formulario, rate limit en `/login` y `/registro`.
- Registro (siempre `CLIENTE`, normaliza nombres, correo en minúsculas), login con mensaje único, 5 fallos → 15 min de bloqueo, regeneración de sesión, logout.
- Middlewares `requiereSesion`, `requiereRol('DUENO')`, etc.; cambio obligatorio de contraseña si `debe_cambiar_password`.
- `npm run seed:admin`.
- **Prueba:** registrarse, cerrar sesión, fallar 5 veces y ver el bloqueo, entrar como dueño.
- **Commit:** `F2: registro, login, roles y seed del dueño`

### Despliegue en AWS ✅
- Crear en AWS el servidor EC2 con IP fija, la base RDS for PostgreSQL y el dominio gratuito en DuckDNS (Pasos 2 a 6 de `docs/GUIA_AWS.md`).
- Preparar el servidor con un solo comando (Node 22, Caddy con HTTPS, servicio systemd) y cargar las variables de entorno.
- Workflow de GitHub Actions: corre las pruebas con PostgreSQL y, si pasan, entra por SSH al EC2, actualiza el código y reinicia (las migraciones se aplican solas al arrancar).
- **Prueba:** registrarse e iniciar sesión **desde un celular con datos móviles** en https://canchas-pem.duckdns.org.
- **Commit:** `Despliegue: servidor en AWS y workflow de GitHub Actions`

### F3 — Canchas, horarios, bloqueos y configuración (solo Dueño) ✅
- Formularios con zod: montos con regex estricta (`^\d{1,3}(\.\d{1,2})?$`, sin `1e6` ni comas), rango 10–300, nocturno ≥ diurno.
- Horarios por día con la regla "si deja reservas futuras fuera, no se guarda y se listan".
- Bloqueos con `FOR UPDATE` sobre la cancha; rechazo si hay reservas activas en el rango.
- Desactivar cancha solo si no tiene reservas futuras activas. Todo cambio va a la bitácora.
- **Prueba:** crear "Cancha 1", intentar precio `1e6`, `-5`, `10.999`; cerrar el domingo; bloquear una tarde.
- **Commit:** `F3: canchas, horarios, bloqueos y configuración`

### F4 — Disponibilidad y grilla ✅
- `services/disponibilidad.js`: función que recibe horario, bloqueos, reservas y "ahora" y devuelve los bloques con su estado. Sin acceso a BD dentro → fácil de probar.
- Página pública de canchas con precios; grilla por fecha, con el estado de cada hora en texto además del color.
- Selector de fecha limitado a hoy…hoy+ventana; validación de fechas imposibles (`2026-02-30`).
- **Prueba:** ver la grilla de hoy (horas pasadas en gris, la próxima hora gris si faltan menos de 30 min), un día cerrado, un bloqueo.
- **Commit:** `F4: disponibilidad y grilla`

### F5 — Reservas con protección contra cruce + prueba de concurrencia ✅
- Selección de 1–3 horas consecutivas → resumen calculado en el servidor (montos en céntimos enteros) → "Acepto las condiciones" → confirmar con clave de idempotencia.
- Transacción: expirar vencidas → `SELECT … FOR UPDATE` cancha y usuario → todas las validaciones → `INSERT` → `COMMIT`. Error `23P01` → **409** "Esa hora se acaba de ocupar. Elige otra.".
- Precio cambiado desde el resumen → se muestra el nuevo y se pide reconfirmar.
- "Mis reservas" y cancelación por el cliente (verifica propietario, IDOR).
- **Prueba automática:** 10 reservas simultáneas al mismo horario → exactamente 1 éxito. **Prueba manual:** doble clic, dos pestañas, botón atrás + reenviar.
- **Commit:** `F5: reservas con protección contra cruce y prueba de concurrencia`

### F6 — Adelanto Yape, verificación, expiración y estados ✅
- Pantalla de pago: número Yape, titular, monto exacto, cuenta regresiva; registro del número de operación (único).
- Job cada 60 s que expira `PENDIENTE_PAGO` vencidas.
- Encargado: "Pago recibido" / "Pago no encontrado" (motivo). Máquina de estados centralizada: cualquier transición no listada se rechaza.
- Antiabuso (3 expiradas en 7 días, 2 inasistencias) y devoluciones.
- **Prueba:** con `minutos_para_pagar = 10`, dejar expirar una reserva; registrar pago y verificarlo como encargado.
- **Commit:** `F6: adelanto Yape, verificación, expiración automática y antiabuso`

### F7 — Tiempo real con Socket.IO ✅
- Salas `cancha:<id>:<fecha>` y `admin` (la sesión de Express se comparte con Socket.IO para saber quién es admin).
- Se emite **después del COMMIT**: reserva creada/expirada/cancelada/rechazada, bloqueo creado/eliminado, cancha desactivada.
- El servidor manda la grilla ya calculada; el navegador solo la dibuja y nunca decide disponibilidad.
- **Prueba:** dos navegadores en la misma grilla; reservar en uno y ver el cambio en el otro sin recargar.
- **Commit:** `F7: tiempo real con Socket.IO`

### F8 — Panel admin, reportes y bitácora ✅
- Hoy, Pagos por verificar (contador en vivo), Reserva manual, Devoluciones, Usuarios (crear encargado/dueño con contraseña temporal, desactivar, suspender/reactivar clientes, último dueño protegido, nadie se desactiva a sí mismo), Reportes (solo Dueño), Bitácora (solo lectura).
- **Prueba:** entrar como encargado y comprobar que no ve Reportes ni Configuración, ni escribiendo la URL a mano.
- **Commit:** `F8: panel administrativo, reportes y bitácora`

### F9 — Seguridad final y casos límite ✅
- Casos límite de la sección 12 de la especificación, revisados en [`VERIFICACION.md`](VERIFICACION.md); pruebas con `curl` sin interfaz (sin CSRF, rol ajeno, id ajeno).
- Página de error amigable, logs sin contraseñas, `npm run admin:recuperar`, `README.md`, `.env.example`.
- **Commit:** `F9: seguridad final y casos límite`

### Rediseño y pago completo ✅
- La cancha en 3D es el horario (sección 5), con fotos de la cancha de día y de noche.
- El cliente elige entre pagar el adelanto o el total (decisión 9).
- **Prueba:** reservar en celular y laptop, con y sin 3D; pagar el total y ver que en la cancha ya no se debe nada.

---

## 4. Esquema SQL (`001_esquema.sql`)

Decisiones de diseño:
- Estados y roles como `TEXT` con `CHECK`: igual de seguros que un `ENUM` y más fáciles de leer.
- Horas del negocio como enteros 0–24 (solo se permiten horas en punto y el cierre puede ser 24:00).
- No se usa `citext`: así la única extensión que se necesita es `btree_gist`, permitida por defecto en Amazon RDS.

```sql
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
```

Datos iniciales (`002_datos_iniciales.sql`): la fila de `configuracion` con valores de ejemplo editables y los 7 días de `horarios_atencion` (por ejemplo 08:00–23:00). El dueño se crea con `npm run seed:admin`.

---

## 5. Identidad visual

La página gira alrededor de una idea: **la cancha en 3D es el horario**. Cada franja de grass es una hora. Una hora ocupada tiene un partido encima; la hora elegida se levanta en amarillo y la pelota cae ahí. Si la hora es de día, se ve de día; si es de noche, oscurece y se prenden las torres de luz. Tocar una franja equivale a tocar esa hora en la lista.

- **3D:** se dibuja en el navegador con three.js. El código está en `src/navegador/cancha-3d/` y se empaqueta con `npm run cancha-3d` en `public/js/cancha-3d.js`, que se sube al repositorio. No se usan modelos ni texturas de terceros: todo se genera en el código.
- **La lista de horas manda.** El 3D solo dibuja lo que dice la lista (`#grilla`), que funciona sin él. Se trae al final de la carga. Con ahorro de datos, sin WebGL o sin JavaScript queda una imagen fija de la misma escena (`cancha-3d.webp` y `cancha-3d-celular.webp`).
- **Equipos lentos:** si el dibujo va lento, baja la calidad; si aun así no puede, lo deja quieto. Con "menos movimiento" activado en el equipo, también queda quieto.
- **Colores:** fondo verde casi negro (`#07110C`), los verdes del grass, amarillo de los reflectores (`#FFD34A`) para lo elegido y lo que hay que mirar, y naranja de los petos (`#FF5C1F`), que se usa solo para reservar.
- **Letra:** Mona Sans, ancha en los títulos. Se sirve desde el propio servidor.
- **Formas:** esquinas redondeadas, y un panel de vidrio sobre la cancha con los días y las horas. Cada reserva se ve como una entrada. Botones de 44 px o más y letra de 15 px o más.
- **Textos:** como hablaría el dueño, con horas de 12 ("8:00 p. m."). El panel de administración conserva las horas de 24.
- **Fotos:** la cancha de día y la cancha de noche, juntas en el horario de atención. Si falta una, ese lugar no aparece.

Imágenes opcionales en `public/img/`: `logo`, `cancha-dia` y `cancha-noche` (la cancha de día, y de noche con las luces prendidas) y `yape-qr`, en formato svg, webp, jpg o png.

La franja de cada hora se dibuja en dos lugares que deben coincidir: `src/views/canchas/_horas.ejs` (servidor) y `public/js/tiempo-real.js` (cambios en vivo).

---

## 6. Decisiones

La especificación dejaba estos puntos abiertos. Se resolvieron así:

1. **Longitud del número de operación Yape.** Se aceptan **solo dígitos, entre 6 y 12**, porque la longitud exacta no está confirmada.
2. **QR de Yape.** Se muestran siempre el número y el titular. Si existe el archivo `public/img/yape-qr.png`, también se muestra el QR. No se suben imágenes desde el panel.
3. **Datos del primer dueño.** `celular`, `nombres` y `apellidos` son obligatorios, así que hay variables opcionales `ADMIN_NOMBRES`, `ADMIN_APELLIDOS` y `ADMIN_CELULAR`, con valores por defecto ("Dueño", "Principal", `900000000`).
4. **Tarifa nocturna.** Una hora se cobra como nocturna si **empieza** a la hora nocturna o después (con 18:00, la de 17:00–18:00 es diurna y la de 18:00–19:00 es nocturna).
5. **Cancelar antes de pagar.** El cliente **también puede cancelar una `PENDIENTE_PAGO`**: libera el horario al instante en vez de esperar la expiración, sin devolución porque no pagó y sin contar para el antiabuso. El admin puede cancelar `PENDIENTE_PAGO`, `EN_VERIFICACION` y `CONFIRMADA` con motivo; si había pago registrado, `devolucion = PENDIENTE`.
6. **Reserva manual del admin.** Entra directo como `CONFIRMADA`. Con `EFECTIVO`, adelanto 0 (paga en el local). Con `YAPE`, el admin escribe el número de operación (también único) y se guarda el adelanto.
7. **Ingresos del mes.** Lo pagado por adelantado en reservas `CONFIRMADA`, `NO_ASISTIO` y canceladas sin devolución (el negocio se quedó con ese dinero) + el precio total de las `COMPLETADA`. No cuentan las devoluciones.
8. **Node 22.** Tiene soporte hasta abril de 2027.
9. **Pagar todo por adelantado.** Si se exige adelanto, el cliente elige en el resumen entre pagar el adelanto o el total. El navegador manda solo la opción; el monto lo calcula el servidor. `monto_adelanto` guarda lo que se paga por Yape (con pago completo es igual a `precio_total`), así que la base de datos no cambia. La devolución sigue la misma regla: con `horas_devolucion` o más se devuelve lo pagado; con menos, no.
10. **Día cerrado (feriado, mantenimiento).** Se hace con un bloqueo. Si los bloqueos cubren todas las horas que quedaban del día, el cliente no ve horas: solo que está cerrado y el motivo. Si cubren una parte, esas horas salen como «No se alquila».

---

## 7. Costos en AWS

La cuenta está en el **plan gratuito**: US$ 100 de crédito hasta el 17/06/2027 y **ningún cobro** mientras no se haga clic en "Actualizar". Si el crédito se acabara, AWS detiene los servicios en vez de cobrar.

| Recurso | Configuración | Costo aproximado (se descuenta del crédito) |
|---|---|---|
| EC2 | `t3.micro`, Ubuntu 24.04, 20 GB | ~US$ 9/mes |
| Elastic IP | 1 IP pública fija | ~US$ 3.6/mes |
| RDS for PostgreSQL | `db.t4g.micro`, 20 GB, una zona | ~US$ 14/mes |
| **Total** | | **~US$ 27/mes → el crédito alcanza para unos 3 meses** |

Región: **EE. UU. Este (Ohio) `us-east-2`**, con los mismos precios que Norte de Virginia.

Para dar de baja los servicios: terminar la instancia EC2, eliminar la base RDS y liberar la Elastic IP. Los pasos están en [`GUIA_AWS.md`](GUIA_AWS.md).
