# ESPECIFICACIÓN — Sistema de Reserva de Canchas Sintéticas

Proyecto del curso **Sistemas Distribuidos** — UNAMAD
Autor: José Antonio Huamán García — GitHub: `joseantoniohg26`
Entrega: 29/12/2026, 08:00

> **Cambio de nube (16/12/2026):** el despliegue pasa de Microsoft Azure a **AWS**, porque Azure for Students no reconoció el correo de la UNAMAD. El enunciado del curso acepta AWS, Azure o Google Cloud. Las reglas del sistema no cambian.

Este documento es la fuente de verdad del sistema. Toda regla aquí descrita se valida **en el servidor**; la validación en el navegador es solo para comodidad del usuario.

---

## 1. Objetivo

Aplicación web para que los clientes de un complejo deportivo reserven canchas sintéticas por horas desde cualquier dispositivo, y para que el dueño y sus encargados administren reservas, pagos de adelanto y la configuración del negocio. Se despliega en **Amazon Web Services (AWS)** con URL pública.

Concepto distribuido central: varios clientes en distintos dispositivos compiten por los mismos horarios; la **base de datos garantiza que nunca existan dos reservas que se crucen**, y los cambios se difunden en tiempo real a todos los dispositivos conectados.

Alcance: **un solo complejo deportivo con varias canchas**. El nombre del complejo es configurable (no va escrito en el código).

---

## 2. Tecnologías

| Capa | Tecnología |
|---|---|
| Servidor | Node.js 22 LTS + Express |
| Vistas | EJS renderizado en el servidor + JavaScript del lado del cliente para tiempo real |
| Tiempo real | Socket.IO (salas por `cancha:fecha`) |
| Base de datos | PostgreSQL (Amazon RDS for PostgreSQL) con extensión `btree_gist` |
| Acceso a BD | `pg` (node-postgres), consultas **siempre parametrizadas** |
| Validación | `zod` (esquemas compartidos para cada formulario/endpoint) |
| Fechas y zona horaria | `luxon`, zona fija `America/Lima` |
| Contraseñas | `bcrypt` (costo 12) |
| Sesiones | `express-session` + `connect-pg-simple` (sesiones guardadas en PostgreSQL) |
| Seguridad | `helmet`, `express-rate-limit`, protección CSRF (token por formulario + cookies `sameSite`) |
| Pruebas | `vitest` (reglas de negocio y prueba de concurrencia) |
| Nube | AWS: Amazon EC2 (Ubuntu, Node.js detrás de Caddy con HTTPS) + Amazon RDS for PostgreSQL, despliegue con GitHub Actions |

---

## 3. Roles

| Rol | Cómo se crea | Permisos |
|---|---|---|
| **Visitante** | — | Ver canchas, precios y disponibilidad. No reserva. |
| **Cliente** | Registro público | Reservar, pagar adelanto (registrar número de operación), ver y cancelar sus reservas. |
| **Encargado** | Lo crea un Dueño | Reservas del día, verificar pagos, reservas manuales, marcar asistencia/no asistencia, cancelar con motivo. **No** cambia precios, horarios ni configuración, **no** ve reportes de ingresos, **no** crea admins. |
| **Dueño** | Script inicial (seed) o lo crea otro Dueño | Todo lo anterior + canchas, precios, horarios, bloqueos, configuración, reportes, gestión de encargados, dueños y clientes. |

Reglas:
- El registro público **siempre** crea rol `cliente`. El rol nunca se toma de datos enviados por el navegador.
- El primer Dueño se crea con `npm run seed:admin` usando `ADMIN_EMAIL` y `ADMIN_PASSWORD` de variables de entorno.
- Un admin creado por otro recibe **contraseña temporal** y está obligado a cambiarla en su primer inicio de sesión (`debe_cambiar_password = true`).
- No se puede desactivar ni quitar el rol al **último Dueño activo**.
- Nadie puede desactivarse a sí mismo.
- Los usuarios administrativos no se eliminan: se desactivan (se conserva su historial).

### Recuperación de acceso
- Encargado olvida contraseña → un Dueño genera una temporal.
- Dueño olvida contraseña → otro Dueño genera una temporal.
- Único Dueño olvida contraseña → comando de emergencia `npm run admin:recuperar -- --email=<correo>` ejecutado desde la consola del servidor EC2 (EC2 Instance Connect). Genera una contraseña temporal, la muestra una sola vez en la consola y registra el evento en la bitácora.
- Cliente olvida contraseña → un Dueño o Encargado le genera una temporal. (Recuperación por correo: fuera de alcance.)

---

## 4. Configuración del negocio (solo Dueño)

Tabla de una sola fila `configuracion`:

| Campo | Regla |
|---|---|
| Nombre del complejo | 3–60 caracteres, letras, números, espacios y `.,-'` |
| Dirección | 5–120 caracteres |
| Teléfono de contacto | 9 dígitos, empieza con 9 |
| ¿Exige adelanto? | Sí / No |
| Porcentaje de adelanto | Entero entre 20 y 100 |
| Número Yape/Plin | 9 dígitos, empieza con 9 |
| Titular Yape/Plin | Solo letras y espacios, 3–60 caracteres |
| Minutos para pagar | Entero entre 10 y 60 (por defecto 20) |
| Horas mínimas para cancelar con devolución | Entero entre 1 y 72 (por defecto 24) |
| Horas mínimas para que el cliente cancele | Entero entre 1 y 24 (por defecto 3) |
| Ventana de reserva (días hacia adelante) | Entero entre 1 y 30 (por defecto 14) |
| Hora de inicio de tarifa nocturna | Hora en punto entre 16:00 y 21:00 (por defecto 18:00) |

### 4.1 Horario de atención por día de la semana
Cada día (lunes a domingo): `abierto` (bool), `apertura`, `cierre`.
- Horas en punto únicamente (`HH:00`).
- `apertura < cierre`. No cruza medianoche; cierre máximo 24:00.
- Si un cambio deja **reservas futuras activas** fuera del nuevo horario, **no se guarda**; se devuelve la lista de reservas afectadas.

### 4.2 Bloqueos
Bloqueo de un rango de fecha/hora para una cancha o para todas, con motivo obligatorio (5–200 caracteres).
- No se permiten bloqueos en el pasado; `inicio < fin`; en horas en punto.
- Si en el rango hay reservas activas, **no se crea**; se devuelve la lista para que el admin las cancele primero.
- Al crear o eliminar un bloqueo se emite evento en tiempo real.

### 4.3 Canchas

| Campo | Regla |
|---|---|
| Nombre | 3–40 caracteres; letras, números y espacios (aquí sí se permiten números: "Cancha 1"); único sin distinguir mayúsculas |
| Tipo | Lista cerrada: `FUTBOL_5`, `FUTBOL_7`, `VOLEY` |
| Precio diurno por hora | Decimal, 2 decimales máximo, **S/ 10.00 – S/ 300.00** |
| Precio nocturno por hora | Mismo rango y **≥ precio diurno** |
| Activa | Sí / No |

- Montos: se rechazan negativos, cero, texto, notación científica (`1e6`), separadores de miles, más de 2 decimales y valores fuera de rango. En BD: `NUMERIC(8,2)`. **Nunca `float`.**
- Las canchas no se eliminan; se desactivan. No se puede desactivar una cancha con reservas futuras activas.
- Cambiar precios **no** altera reservas existentes: cada reserva guarda su precio.

---

## 5. Disponibilidad

Disponibles = horario de atención del día − bloqueos − reservas activas − horas pasadas.

Bloques de **1 hora**. Estados visuales:
- Libre (verde)
- En proceso (amarillo): reserva pendiente de pago o en verificación
- Ocupado (rojo)
- No disponible (gris): cerrado, bloqueado o pasado

A otros usuarios **nunca** se les muestra nombre, celular ni datos de quien reservó.

### Reglas de fecha y hora
- Fecha entre **hoy** y **hoy + ventana de reserva**.
- Fechas válidas de calendario (rechazar 31/02, 30/02, años absurdos). Formato `YYYY-MM-DD`.
- Si la fecha es hoy: la hora de inicio debe ser **≥ ahora + 30 minutos**.
- **Todos los cálculos en `America/Lima`.** El servidor en AWS corre en UTC; nunca usar `new Date()` sin zona para lógica de negocio.

---

## 6. Proceso de reserva del cliente

1. Elige cancha y fecha; ve la grilla.
2. Selecciona **1 a 3 horas consecutivas**.
3. Resumen: total y adelanto **calculados por el servidor** (tarifa diurna/nocturna por cada hora; adelanto = total × porcentaje, redondeado a 2 decimales). Se muestra la política de cancelación y el cliente debe marcar **"Acepto las condiciones"**.
4. Confirmar (botón se desactiva; la petición lleva una **clave de idempotencia**).
5. El servidor valida todo dentro de una transacción e intenta insertar.
6. Resultado:
   - Si exige adelanto → `PENDIENTE_PAGO` con `expira_en = ahora + minutos_para_pagar`. Se muestra QR/número Yape, monto exacto y cuenta regresiva.
   - Si no exige adelanto → `CONFIRMADA` (pago en el local).
7. Se emite el evento en tiempo real a la sala `cancha:fecha`.

### Validaciones del servidor al reservar
- Usuario autenticado, rol cliente, cuenta activa y sin bloqueo temporal.
- Cancha existe y está activa.
- Fecha dentro de la ventana; reglas de hora del punto 5.
- Horas consecutivas, 1 a 3, todas dentro del horario de atención (una reserva que cruce el cierre se rechaza).
- Ninguna hora bloqueada ni ocupada (incluidas horas intermedias).
- Máximo **2 reservas futuras activas** por cliente.
- Máximo **1 reserva `PENDIENTE_PAGO`** por cliente a la vez.
- Precio enviado por el navegador se ignora; si el precio cambió desde que vio el resumen, se devuelve el nuevo precio y se pide confirmar de nuevo.

### Registro del pago
- El cliente ingresa el **número de operación** de Yape/Plin.
- Solo dígitos; la longitud exacta se definirá con una captura real de Yape (pendiente de confirmar).
- **Único en todo el sistema** (un mismo pago no sirve para dos reservas).
- Solo mientras la reserva está en `PENDIENTE_PAGO` y no expiró. Pasa a `EN_VERIFICACION`.

### Verificación por el encargado
- `Pago recibido` → `CONFIRMADA`.
- `Pago no encontrado` + motivo obligatorio → `RECHAZADA`; el horario se libera.
- Las reservas `EN_VERIFICACION` **no expiran solas** (el cliente ya pagó). El panel muestra contador y alerta en vivo.

### Expiración automática
Un proceso cada 60 s pasa a `EXPIRADA` toda reserva `PENDIENTE_PAGO` con `expira_en < ahora` y emite el evento de liberación. Además, antes de cada intento de reserva se ejecuta la misma expiración dentro de la transacción.

### Antiabuso
- 3 reservas expiradas en 7 días → el cliente no puede reservar por 7 días (`bloqueado_reservas_hasta`).
- 2 inasistencias (`NO_ASISTIO`) → cuenta `SUSPENDIDA` hasta que un admin la reactive.

---

## 7. Estados de la reserva

```
PENDIENTE_PAGO ──(expira)──────────────► EXPIRADA
      │
      ▼ (registra número de operación)
EN_VERIFICACION ──(pago no encontrado)─► RECHAZADA
      │
      ▼ (pago recibido)
CONFIRMADA ──► COMPLETADA          (admin; solo desde la hora de inicio)
           ──► NO_ASISTIO          (admin; desde inicio + 15 min)
           ──► CANCELADA_CLIENTE   (cliente; hasta N horas antes)
           ──► CANCELADA_ADMIN     (admin; motivo obligatorio)
```

- Estados que **ocupan el horario**: `PENDIENTE_PAGO`, `EN_VERIFICACION`, `CONFIRMADA`.
- Estados finales: `EXPIRADA`, `RECHAZADA`, `COMPLETADA`, `NO_ASISTIO`, `CANCELADA_CLIENTE`, `CANCELADA_ADMIN`. No cambian nunca.
- Cualquier transición no listada se rechaza en el servidor.

### Devoluciones del adelanto
- Cliente cancela con ≥ `horas_devolucion` de anticipación → `devolucion = PENDIENTE`; el admin marca `DEVUELTA` cuando reembolsa (fuera del sistema).
- Cliente cancela con menos anticipación → sin devolución.
- Cancelación por el admin → siempre `devolucion = PENDIENTE` si hubo adelanto.
- `NO_ASISTIO` → sin devolución.

---

## 8. Protección contra doble reserva (núcleo distribuido)

Problema: "verificar si está libre y luego insertar" produce una **condición de carrera** cuando dos peticiones llegan a la vez.

Solución en PostgreSQL:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE reservas ADD CONSTRAINT reservas_sin_cruce
  EXCLUDE USING gist (cancha_id WITH =, rango WITH &&)
  WHERE (estado IN ('PENDIENTE_PAGO','EN_VERIFICACION','CONFIRMADA'));
```

- `rango` es `tstzrange` `[inicio, fin)`.
- Si la inserción viola la restricción (código `23P01`), se responde **409** con el mensaje "Este horario acaba de ser reservado por otra persona" y se refresca la grilla.
- Para evitar carrera entre **bloqueos y reservas**, ambas operaciones toman `SELECT ... FOR UPDATE` sobre la fila de la cancha dentro de su transacción.
- La BD es la **fuente de verdad**: funciona aunque haya varias instancias del servidor.
- Prueba automatizada obligatoria: lanzar 10 reservas simultáneas al mismo horario y verificar que exactamente 1 tenga éxito.

> En Amazon RDS for PostgreSQL la extensión `btree_gist` está permitida por defecto; la migración la crea con el usuario administrador de la base.

---

## 9. Usuarios: registro, login y contraseñas

| Campo | Regla |
|---|---|
| Nombres | 2–50 caracteres; solo letras (incluye á é í ó ú ü ñ) con un espacio entre palabras; sin números, símbolos ni emojis; se normaliza a mayúscula inicial |
| Apellidos | Igual que nombres |
| Celular | 9 dígitos, empieza con 9; único |
| Correo | Formato válido, máximo 100, guardado en minúsculas; único |
| Contraseña | 8–64 caracteres; al menos 1 mayúscula, 1 minúscula y 1 número; distinta del correo; con confirmación |

Regex de nombre: `^[A-Za-zÁÉÍÓÚáéíóúÜüÑñ]+( [A-Za-zÁÉÍÓÚáéíóúÜüÑñ]+)*$` (tras recortar espacios).

Seguridad:
- Contraseñas con `bcrypt`; nunca se devuelven ni se registran en logs.
- Login fallido → mensaje único "Correo o contraseña incorrectos".
- 5 intentos fallidos → bloqueo de 15 minutos para ese correo. Además, límite de peticiones por IP en `/login` y `/registro`.
- Cookie de sesión `httpOnly`, `secure`, `sameSite=lax`, duración 8 horas. Se regenera el ID de sesión al iniciar sesión.
- Si la sesión vence durante una reserva → login y regreso a la selección.

---

## 10. Panel administrativo

- **Hoy**: reservas del día por cancha y hora; acciones Completada / No asistió / Cancelar (motivo).
- **Pagos por verificar**: lista en vivo con contador.
- **Reserva manual**: nombre y celular (sin cuenta), mismas validaciones y misma protección contra cruce; método de pago `EFECTIVO` o `YAPE`.
- **Devoluciones pendientes**: marcar como devuelta.
- **Canchas, horarios, bloqueos, configuración** (solo Dueño).
- **Usuarios**: clientes (suspender, reactivar, restablecer contraseña); encargados y dueños (solo Dueño).
- **Reportes** (solo Dueño): reservas por día, ingresos del mes (adelantos de reservas confirmadas/completadas + pagos completados), ocupación por cancha.
- **Bitácora** (solo Dueño): solo lectura.

---

## 11. Bitácora

Tabla de solo inserción con: usuario, acción, entidad, id, detalle (JSON) y fecha. Se registra: inicio de sesión de admins, creación/desactivación de usuarios administrativos, restablecimiento de contraseñas, verificación/rechazo de pagos, cancelaciones, devoluciones, cambios de precios, horarios, bloqueos y configuración, y uso del comando de emergencia. No se edita ni se borra desde la aplicación.

---

## 12. Casos límite obligatorios

- Doble clic o dos pestañas → una sola reserva (idempotencia).
- IDOR: un cliente no puede ver ni cancelar reservas ajenas cambiando el id en la URL; siempre se verifica propietario.
- El precio cambia durante el resumen → se informa y se reconfirma.
- La cancha se desactiva o se crea un bloqueo mientras alguien mira → actualización en vivo.
- Botón "atrás" y reenvío del formulario → no duplica (patrón POST/redirect/GET + idempotencia).
- Cliente suspendido o con bloqueo de reservas intenta reservar → rechazo con mensaje claro.
- Peticiones directas a la API (sin la interfaz) → mismas validaciones y autorización.
- Reserva que cruza el cierre o una hora ocupada intermedia → rechazo.
- Errores internos → mensaje amigable al usuario; detalle solo en logs.

---

## 13. Seguridad general

- Consultas parametrizadas (inyección SQL).
- Escape de toda salida en EJS (`<%= %>`, nunca `<%- %>` con datos de usuarios) (XSS).
- `helmet` con Content-Security-Policy.
- Token CSRF en todos los formularios.
- Límite de tamaño del cuerpo de las peticiones.
- Secretos solo en variables de entorno (`DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`). Archivo `.env` en `.gitignore`; se incluye `.env.example` sin valores reales.
- HTTPS obligatorio en producción (Caddy obtiene el certificado automáticamente y redirige HTTP → HTTPS).

---

## 14. Modelo de datos (resumen)

- `usuarios` (id, nombres, apellidos, celular UNIQUE, correo UNIQUE, password_hash, rol, estado, debe_cambiar_password, intentos_fallidos, bloqueado_hasta, bloqueado_reservas_hasta, inasistencias, creado_en)
- `configuracion` (fila única, campos del punto 4)
- `horarios_atencion` (dia_semana PK 1–7, abierto, apertura, cierre)
- `canchas` (id, nombre, tipo, precio_dia, precio_noche, activa)
- `bloqueos` (id, cancha_id NULL = todas, rango tstzrange, motivo, creado_por, creado_en)
- `reservas` (id, cancha_id, cliente_id NULL, cliente_nombre, cliente_celular, rango tstzrange, horas, precio_total, monto_adelanto, estado, numero_operacion UNIQUE NULL, metodo_pago, devolucion, expira_en, motivo, clave_idempotencia UNIQUE, creado_por, creado_en, actualizado_en) + restricción EXCLUDE
- `bitacora` (id, usuario_id, accion, entidad, entidad_id, detalle JSONB, creado_en)
- `sesiones` (connect-pg-simple)

---

## 15. Tiempo real (Socket.IO)

- Sala por `cancha:<id>:<fecha>`; el cliente se une al ver la grilla.
- Eventos: `horario:actualizado` (reserva creada/expirada/cancelada/rechazada, bloqueo creado/eliminado, cancha desactivada).
- Sala `admin` (solo usuarios autenticados con rol admin): `pago:por-verificar`, `reserva:nueva`.
- El servidor envía el estado; el cliente nunca decide disponibilidad.
- En AWS: Caddy reenvía las conexiones WebSocket sin configuración extra; se mantiene **1 instancia** EC2.

---

## 16. Fuera de alcance (mejoras futuras)

- Pago automático con pasarela (Culqi, Izipay, Mercado Pago).
- Recuperación de contraseña por correo.
- Notificaciones por WhatsApp.
- Varios complejos deportivos.

---

## 17. Estructura de carpetas

```
reservas-canchas/
├── src/
│   ├── app.js                # configuración de Express
│   ├── server.js             # arranque HTTP + Socket.IO
│   ├── config/               # variables de entorno, zona horaria
│   ├── db/                   # pool de pg, migraciones, seeds
│   ├── middlewares/          # auth, roles, csrf, errores, rate limit
│   ├── validators/           # esquemas zod
│   ├── services/             # reglas de negocio (reservas, disponibilidad, pagos)
│   ├── routes/               # rutas públicas, cliente, admin
│   ├── sockets/              # eventos en tiempo real
│   ├── jobs/                 # expiración de reservas
│   └── views/                # plantillas EJS
├── public/                   # css, js, imágenes
├── scripts/                  # seed:admin, admin:recuperar
├── tests/                    # pruebas de reglas y concurrencia
├── .github/workflows/        # despliegue a AWS
├── .env.example
└── README.md
```

---

## 18. Demostración para el video

Laptop + dos celulares con datos móviles abriendo la URL pública:
1. Ambos celulares intentan reservar la misma hora al mismo tiempo → solo uno lo logra; el otro recibe el aviso; la laptop ve el horario cambiar sin recargar.
2. Una reserva pendiente expira y el horario vuelve a verde en todos los dispositivos.
3. El encargado verifica un pago y la reserva del cliente pasa a confirmada en vivo.
