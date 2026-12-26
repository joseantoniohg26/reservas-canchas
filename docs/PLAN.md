# PLAN — Sistema de Reserva de Canchas Sintéticas

Proyecto: Sistemas Distribuidos, UNAMAD · Entrega: **29/12/2026, 08:00**
Fuente de verdad: `ESPECIFICACION.md`. Este plan no cambia ninguna regla; donde la especificación deja un hueco, lo marco en la sección 6 con una propuesta para que la confirmes.

---

## 0. Qué hacer HOY (17/12), en este orden

1. ~~Activar la nube~~ ✅ **AWS**, plan gratuito con US$ 100 de crédito. Azure for Students no reconoció el correo de la UNAMAD, Azure gratuito rechazó la cuenta, GitHub Education no aprobó y Google Cloud pedía un prepago de S/ 100.
2. **Protección de la cuenta AWS**: verificación en dos pasos (MFA) y presupuesto de gasto cero (Paso 1 de `docs/GUIA_AWS.md`).
3. ~~Crear el repositorio~~ ✅ `joseantoniohg26/reservas-canchas` (público).
4. ~~Responder las decisiones de la sección 6~~ ✅ Aprobadas todas.
5. ~~Elegir dónde programamos~~ ✅ Opción A: en la nube.

Mañana (18/12) empezamos la Fase 1.

---

## 1. Dónde se programa: dos opciones

Esta conversación corre en un contenedor en la nube, no en tu PC. Eso abre una opción más cómoda:

| | **A. Programo aquí en la nube (recomendado)** | B. Programas en tu PC con Windows |
|---|---|---|
| Qué instalas | Solo Git (y opcionalmente Node + PostgreSQL para correrlo local) | Node 22, PostgreSQL 16, Git, VS Code, Claude Code |
| Cómo pruebas cada fase | En la URL pública de AWS (cada push se despliega solo) o en tu PC si instalaste Node/PostgreSQL | En `http://localhost:3000` |
| Riesgo | Bajo: yo pruebo con PostgreSQL y un navegador real antes de cada push | Problemas típicos de Windows (PATH, servicio de PostgreSQL, puertos) |

Con la opción A conviene **desplegar a AWS temprano** (al final de la Fase 2, no en la 10). Así cada fase se prueba directamente en la URL pública, desde tu celular, y los problemas de la nube aparecen con tiempo para resolverlos.

### Herramientas en Windows (PowerShell como administrador)

Imprescindible en ambas opciones:
```powershell
winget install --id Git.Git -e
winget install --id Microsoft.VisualStudioCode -e
```

Para correr la app en tu PC (obligatorio en B, opcional en A):
```powershell
winget install --id CoreyButler.NVMforWindows -e
# cierra y abre PowerShell
nvm install 22
nvm use 22
node -v   # debe decir v22.x

winget install --id PostgreSQL.PostgreSQL.16 -e
# durante la instalación anota la contraseña del usuario "postgres"
# btree_gist viene incluido en el instalador de Windows
```

No hace falta instalar nada de AWS: todo se hace desde la consola web, y el servidor se maneja desde el navegador con **EC2 Instance Connect**.

Por qué PostgreSQL nativo y no Docker: Docker Desktop en Windows necesita WSL2 y bastante RAM; para un proyecto con una sola base de datos no compensa.

---

## 2. Arquitectura en una imagen

```
 Celular 1 ─┐                     AWS · EC2 t3.micro (Ubuntu, 1 instancia, IP fija)
 Celular 2 ─┼── HTTPS + WebSocket ─►  Caddy (certificado HTTPS automático)
 Laptop   ──┘   <nombre>.duckdns.org     │
                                         ▼
                                      Node 22: Express + EJS + Socket.IO + job cada 60 s
                                         │  consultas parametrizadas (pg) por TLS
                                         ▼
                                  AWS · RDS for PostgreSQL (red privada, sin acceso público)
                                         · EXCLUDE (btree_gist) = nunca dos reservas cruzadas
                                         · sesiones (connect-pg-simple)
 GitHub (push a main) ── GitHub Actions: pruebas → SSH al EC2 → actualizar y reiniciar
```

Ideas que explicarás en el video:
- **La base de datos decide**, no el servidor ni el navegador: la restricción `EXCLUDE` hace imposible el cruce aunque lleguen 10 peticiones a la vez o haya varias instancias.
- **El servidor difunde**: después del `COMMIT` emite `horario:actualizado` a la sala `cancha:<id>:<fecha>`; todos los dispositivos que miran esa grilla se actualizan.
- **Hora de Lima siempre**: el servidor en AWS corre en UTC; toda la lógica usa `luxon` con `America/Lima` y la BD guarda `timestamptz`.

---

## 3. Fases y calendario

Cada fase termina con algo que pruebas en el navegador y un commit. Las fechas dejan colchón para Navidad y para el video.

| Día | Fase |
|---|---|
| Mié 16 | ✅ Plan aprobado, repo creado, cuenta AWS activa con MFA, **F1 terminada** |
| Jue 17 | F2 |
| Vie 18 | **Despliegue temprano en AWS** + F3 |
| Sáb 19 | F4 |
| Dom 20 | F5 |
| Lun 21 | F6 |
| Mar 22 | F7 |
| Mié 23 | F8 |
| Jue 24 | Nochebuena: libre / colchón |
| Vie 25 | Navidad: libre / colchón |
| Sáb 26 | F9 |
| Dom 27 | F10: pruebas con celulares y **grabación** |
| Lun 28 | Edición del video y **subir todo al aula virtual** |
| Mar 29 08:00 | Entrega (ya subida desde el 28) |

### F1 — Base del proyecto, conexión a BD y migraciones ✅
- Estructura de carpetas de la sección 17, `package.json`, scripts `dev`, `start`, `migrate`, `test`.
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
- **Prueba:** registrarte, cerrar sesión, fallar 5 veces y ver el bloqueo, entrar como dueño.
- **Commit:** `F2: registro, login, roles y seed del dueño`

### Despliegue temprano (adelantado desde F10)
- Crear en AWS el servidor EC2 con IP fija, la base RDS for PostgreSQL y el dominio gratuito en DuckDNS (Pasos 2 a 6 de `docs/GUIA_AWS.md`).
- Preparar el servidor con un solo comando (Node 22, Caddy con HTTPS, servicio systemd) y cargar las variables de entorno.
- Workflow de GitHub Actions: corre las pruebas con PostgreSQL y, si pasan, entra por SSH al EC2, actualiza el código y reinicia (las migraciones se aplican solas al arrancar).
- **Prueba:** registrarte e iniciar sesión **desde tu celular con datos móviles** en `https://<nombre>.duckdns.org`.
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
- Página pública de canchas con precios; grilla por fecha (verde/amarillo/rojo/gris con ícono y texto además del color).
- Selector de fecha limitado a hoy…hoy+ventana; validación de fechas imposibles (`2026-02-30`).
- **Prueba:** ver la grilla de hoy (horas pasadas en gris, la próxima hora gris si faltan menos de 30 min), un día cerrado, un bloqueo.
- **Commit:** `F4: disponibilidad y grilla`

### F5 — Reservas con protección contra cruce + prueba de concurrencia ✅
- Selección de 1–3 horas consecutivas → resumen calculado en el servidor (montos en céntimos enteros) → "Acepto las condiciones" → confirmar con clave de idempotencia.
- Transacción: expirar vencidas → `SELECT … FOR UPDATE` cancha y usuario → todas las validaciones → `INSERT` → `COMMIT`. Error `23P01` → **409** "Este horario acaba de ser reservado por otra persona".
- Precio cambiado desde el resumen → se muestra el nuevo y se pide reconfirmar.
- "Mis reservas" y cancelación por el cliente (verifica propietario, IDOR).
- **Prueba automática:** 10 reservas simultáneas al mismo horario → exactamente 1 éxito. **Prueba manual:** doble clic, dos pestañas, botón atrás + reenviar.
- **Commit:** `F5: reservas con EXCLUDE, idempotencia y prueba de concurrencia`

### F6 — Adelanto Yape, verificación, expiración y estados ✅
- Pantalla de pago: número Yape, titular, monto exacto, cuenta regresiva; registro del número de operación (único).
- Job cada 60 s que expira `PENDIENTE_PAGO` vencidas.
- Encargado: "Pago recibido" / "Pago no encontrado" (motivo). Máquina de estados centralizada: cualquier transición no listada se rechaza.
- Antiabuso (3 expiradas en 7 días, 2 inasistencias) y devoluciones.
- **Prueba:** con `minutos_para_pagar = 10`, dejar expirar una reserva; registrar pago y verificarlo como encargado.
- **Commit:** `F6: adelanto Yape, verificación, expiración y estados`

### F7 — Tiempo real con Socket.IO ✅
- Salas `cancha:<id>:<fecha>` y `admin` (la sesión de Express se comparte con Socket.IO para saber quién es admin).
- Se emite **después del COMMIT**: reserva creada/expirada/cancelada/rechazada, bloqueo creado/eliminado, cancha desactivada.
- El navegador solo pide la grilla de nuevo al servidor; nunca decide disponibilidad.
- **Prueba:** dos navegadores en la misma grilla; reservar en uno y ver el cambio en el otro sin recargar.
- **Commit:** `F7: tiempo real con Socket.IO`

### F8 — Panel admin, reportes y bitácora ✅
- Hoy, Pagos por verificar (contador en vivo), Reserva manual, Devoluciones, Usuarios (crear encargado/dueño con contraseña temporal, desactivar, suspender/reactivar clientes, último dueño protegido, nadie se desactiva a sí mismo), Reportes (solo Dueño), Bitácora (solo lectura).
- **Prueba:** entrar como encargado y comprobar que no ve Reportes ni Configuración, ni escribiendo la URL a mano.
- **Commit:** `F8: panel administrativo, reportes y bitácora`

### F9 — Seguridad final y casos límite ✅
- Recorrer la sección 12 y la lista de verificación completa; pruebas con `curl` sin interfaz (sin CSRF, rol ajeno, id ajeno).
- Página de error amigable, logs sin contraseñas, `npm run admin:recuperar`, `README.md`, `.env.example`.
- **Commit:** `F9: seguridad final y casos límite`

### F10 — Pruebas reales y video
- Revisar AWS (HTTPS activo, WebSocket funcionando, 1 instancia, alarmas de costo), datos de demo (complejo, 3 canchas, horarios).
- Ensayar las 3 demos de la sección 18 con dos celulares en datos móviles.
- Grabar y editar el video (guion en la sección 8).
- **Commit:** `F10: ajustes finales para la demostración`

### Si el tiempo se acorta, en este orden se recorta
1. Reportes avanzados (dejar solo "reservas por día" e "ingresos del mes").
2. Vista de bitácora (la tabla se sigue llenando).
3. Devoluciones (dejar el campo, sin pantalla).

Nunca se recorta: EXCLUDE + prueba de concurrencia, tiempo real, expiración, despliegue. Son las tres demos del video.

---

## 4. Esquema SQL propuesto (`001_esquema.sql`)

Decisiones de diseño:
- Estados y roles como `TEXT` con `CHECK`: igual de seguros que un `ENUM` y más fáciles de leer en el video.
- Horas del negocio como enteros 0–24 (solo se permiten horas en punto y el cierre puede ser 24:00).
- No uso `citext`: así la única extensión que se necesita es `btree_gist`, permitida por defecto en Amazon RDS.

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

## 6. Decisiones aprobadas

La especificación dejaba estos puntos abiertos. Las 8 propuestas fueron **aprobadas el 17/12/2026**.

1. **Longitud del número de operación Yape.** La especificación dice "pendiente de confirmar". Propuesta: aceptar **solo dígitos, entre 6 y 12**, mientras me mandas una captura real (tapando montos y nombres) para fijar la longitud exacta.
2. **QR de Yape.** La configuración no tiene un campo para la imagen. Propuesta: mostrar número y titular siempre; si existe el archivo `public/img/yape-qr.png`, se muestra también. Subir imágenes desde el panel añade complejidad que no aporta a la nota.
3. **Datos del primer dueño.** El seed solo recibe correo y contraseña, pero `celular`, `nombres` y `apellidos` son obligatorios. Propuesta: variables opcionales `ADMIN_NOMBRES`, `ADMIN_APELLIDOS`, `ADMIN_CELULAR`, con valores por defecto ("Dueño", "Principal", `900000000`).
4. **Tarifa nocturna.** Propuesta: una hora se cobra como nocturna si **empieza** a la hora nocturna o después (con 18:00, la de 17:00–18:00 es diurna y la de 18:00–19:00 es nocturna).
5. **Cancelar antes de pagar.** El diagrama solo permite cancelar desde `CONFIRMADA`. Propuesta: el cliente **también puede cancelar una `PENDIENTE_PAGO`** (libera el horario al instante en vez de esperar la expiración, sin devolución porque no pagó y sin contar para el antiabuso). El admin puede cancelar `PENDIENTE_PAGO`, `EN_VERIFICACION` y `CONFIRMADA` con motivo; si había pago registrado, `devolucion = PENDIENTE`.
6. **Reserva manual del admin.** Propuesta: entra directo como `CONFIRMADA`. Con `EFECTIVO`, adelanto 0 (paga en el local). Con `YAPE`, el admin escribe el número de operación (también único) y se guarda el adelanto.
7. **Ingresos del mes.** Propuesta: adelantos de reservas `CONFIRMADA`, `NO_ASISTIO` y canceladas sin devolución (el negocio se quedó con ese dinero) + precio total de las `COMPLETADA` (pagaron el resto en el local). Se restan las devoluciones `DEVUELTA`.
8. **Node 22.** En diciembre de 2026 Node 22 sigue con soporte (hasta abril de 2027). Lo mantengo como dice la especificación.

**Agregada el 26/12/2026**

9. **Pagar todo por adelantado.** Si se exige adelanto, el cliente elige en el resumen entre pagar el adelanto o el total. El navegador manda solo la opción; el monto lo calcula el servidor. `monto_adelanto` guarda lo que se paga por Yape (con pago completo es igual a `precio_total`), así que la base de datos no cambia. La devolución sigue la misma regla: con `horas_devolucion` o más se devuelve lo pagado; con menos, no.

---

## 7. Lista de verificación al final de cada fase

Marca lo que aplique a la fase que acabas de terminar.

**Siempre**
- [ ] Se probó en el navegador lo que la fase promete (y en el celular si ya está desplegado).
- [ ] `npm test` pasa.
- [ ] No hay contraseñas, `.env` ni secretos en el commit (`git status` antes de commitear).
- [ ] Ningún `new Date()` para lógica de negocio; las fechas pasan por las utilidades de `America/Lima`.
- [ ] Toda consulta SQL es parametrizada (`$1, $2…`), sin concatenar texto.
- [ ] Las vistas usan `<%= %>` con datos de usuarios, nunca `<%- %>`.
- [ ] Los errores muestran un mensaje amigable; el detalle solo va al log.

**Validaciones (F2, F3, F5, F6, F8)**
- [ ] Cada formulario tiene su esquema zod y se valida en el servidor aunque el navegador ya validó.
- [ ] Probado con `curl` sin pasar por la interfaz: mismas respuestas.
- [ ] Montos: rechaza `0`, `-5`, `abc`, `1e6`, `1,000`, `10.999`, `9.99`, `300.01`.
- [ ] Nombres: rechaza números, símbolos, emojis y espacios dobles; normaliza mayúscula inicial.
- [ ] Celular: 9 dígitos que empiezan con 9.
- [ ] Fechas: rechaza `2026-02-30`, `2026-13-01`, formatos distintos de `YYYY-MM-DD`, fechas fuera de la ventana.
- [ ] Horas: solo en punto; hoy, inicio ≥ ahora + 30 min (hora de Lima).

**Autorización (desde F2)**
- [ ] El rol nunca se toma del navegador.
- [ ] Un cliente no ve ni cancela reservas ajenas cambiando el id en la URL (IDOR).
- [ ] Un encargado recibe 403 en precios, horarios, configuración, reportes y gestión de admins, también escribiendo la URL.
- [ ] Todo formulario POST sin token CSRF es rechazado.

**Estados (F5, F6, F8)**
- [ ] Solo ocupan horario `PENDIENTE_PAGO`, `EN_VERIFICACION`, `CONFIRMADA`.
- [ ] Una transición no listada en el diagrama devuelve error (probar, por ejemplo, `EXPIRADA → CONFIRMADA`).
- [ ] `EN_VERIFICACION` no expira sola.
- [ ] `COMPLETADA` solo desde la hora de inicio; `NO_ASISTIO` desde inicio + 15 min.
- [ ] Devoluciones según la sección 7 de la especificación.

**Concurrencia y tiempo real (F5, F7)**
- [ ] La prueba de 10 reservas simultáneas da exactamente 1 éxito.
- [ ] Doble clic, dos pestañas y "atrás + reenviar" crean una sola reserva.
- [ ] El evento se emite después del `COMMIT`, nunca antes.
- [ ] A otros usuarios nunca les llega nombre ni celular de quien reservó.

**Bitácora (F3, F6, F8)**
- [ ] La acción de la fase quedó registrada con usuario, entidad e id.

---

## 8. Guion del video (máximo 10 minutos)

| Tiempo | Contenido |
|---|---|
| 0:00–0:45 | Presentación, problema y el diagrama de arquitectura de la sección 2 |
| 0:45–3:30 | **AWS**: la instancia EC2 y su grupo de seguridad (puertos 22, 80, 443); la base RDS en red privada y su grupo de seguridad (solo acepta al EC2); la IP fija y el dominio; el servidor por EC2 Instance Connect (`systemctl status`, Caddy con HTTPS); una ejecución de GitHub Actions en verde que despliega sola |
| 3:30–5:00 | **Código clave**: la restricción `EXCLUDE`, la transacción de reserva, la prueba de concurrencia corriendo, la emisión por Socket.IO |
| 5:00–9:00 | **Demos** con laptop + dos celulares en datos móviles: (1) reserva simultánea, solo uno gana y la laptop cambia sola; (2) una pendiente expira y vuelve a verde en todos; (3) el encargado verifica un pago y el cliente lo ve confirmado en vivo |
| 9:00–10:00 | Cierre: qué es distribuido en este sistema y mejoras futuras |

Consejos de grabación:
- **OBS Studio** para la pantalla de la laptop.
- Para mostrar los celulares: **scrcpy** (Android, por USB) los refleja en la laptop sin dejar de usar datos móviles. Si no, otra persona filma los dos celulares.
- Para la demo 2, pon `minutos_para_pagar = 10` y prepara la reserva 10 minutos antes de grabar esa parte.

---

## 9. Costos en AWS (cubiertos por el crédito del plan gratuito)

La cuenta está en el **plan gratuito**: US$ 100 de crédito hasta el 17/06/2027 y **ningún cobro** mientras no se haga clic en "Actualizar". Si el crédito se acabara, AWS detiene los servicios en vez de cobrar.

| Recurso | Configuración | Costo aproximado (se descuenta del crédito) |
|---|---|---|
| EC2 | `t3.micro`, Ubuntu 24.04, 20 GB | ~US$ 9/mes |
| Elastic IP | 1 IP pública fija | ~US$ 3.6/mes |
| RDS for PostgreSQL | `db.t4g.micro`, 20 GB, una zona | ~US$ 14/mes |
| **Total** | | **~US$ 27/mes → el crédito alcanza para unos 3 meses** |

Región: **EE. UU. Este (Ohio) `us-east-2`**, la que abre la consola de esta cuenta; mismos precios que Norte de Virginia. Para la demostración la latencia desde Perú no se nota.

Al terminar (después de la nota): terminar la instancia EC2, eliminar la base RDS y liberar la Elastic IP. Pasos en `docs/GUIA_AWS.md`.
