# Verificación de la especificación

Cada regla de [`ESPECIFICACION.md`](../ESPECIFICACION.md), dónde está implementada y qué prueba automática la comprueba. Las pruebas están en `tests/` y se ejecutan con `npm test` (y en cada push con GitHub Actions, antes de desplegar).

Leyenda: ✅ comprobado por prueba automática · 👁 comprobado a mano en el navegador / AWS.

## §3 Roles y acceso

| Regla | Dónde | Prueba |
|---|---|---|
| El registro público siempre crea `CLIENTE`; el rol nunca viene del navegador | `services/usuarios.js` (`registrarCliente`) | ✅ `autenticacion` › registro · `seguridad` › peticiones directas |
| Primer Dueño con `npm run seed:admin` (`ADMIN_EMAIL`, `ADMIN_PASSWORD`) | `scripts/seed-admin.js` | 👁 ejecutado en local y en AWS |
| Admin creado por otro → contraseña temporal y cambio obligatorio | `services/gestion-usuarios.js`, `middlewares/autenticacion.js` (`forzarCambioPassword`) | ✅ `panel-admin` › usuarios |
| Nunca se desactiva ni se quita el rol al último Dueño activo (con candado) | `gestion-usuarios.js` (`cambiarEstadoAdmin`, `cambiarRolAdmin`) | ✅ `panel-admin` › último Dueño |
| Nadie se desactiva a sí mismo | `gestion-usuarios.js` (`verificarPermiso`) | ✅ `panel-admin` › usuarios |
| Los administrativos no se borran: se desactivan; su sesión se corta al instante | `cargarUsuario` | ✅ `autenticacion` › cuenta desactivada |
| Encargado: sin precios, horarios, configuración, reportes ni gestión de admins | `routes/admin.js` (`soloDueno`) | ✅ `admin-negocio` › permisos · `panel-admin` |
| Recuperación: temporal generada por un Dueño / Encargado (clientes) | `restablecerPassword` | ✅ `panel-admin` › usuarios |
| Único Dueño olvida su contraseña → `npm run admin:recuperar` en el servidor, registrado en bitácora | `scripts/admin-recuperar.js` | ✅ `seguridad` › comando de emergencia |

## §4 Configuración, horarios, bloqueos y canchas

| Regla | Dónde | Prueba |
|---|---|---|
| Campos de configuración con sus rangos | `validators/negocio.js` (`configuracionEsquema`) | ✅ `admin-negocio` › configuración |
| Horas en punto; apertura < cierre; cierre máximo 24 | `validarHorarios`, `CHECK` en la BD | ✅ `admin-negocio` › horario |
| Cambio de horario que deja reservas futuras fuera → no se guarda y se listan | `services/horarios.js` | ✅ `admin-negocio` › horario |
| Bloqueo: no en el pasado, inicio < fin, motivo 5–200, rechazo si hay reservas activas (se listan) | `services/bloqueos.js` | ✅ `admin-negocio` › bloqueos |
| Bloqueos y reservas no se cruzan: ambos toman `FOR UPDATE` sobre la cancha | `consultas-reservas.js` (`bloquearCanchas`), `reservas.js` | ✅ `admin-negocio`, `reservas` |
| Montos: sin negativos, cero, texto, `1e6`, comas, >2 decimales; S/ 10–300; `NUMERIC(8,2)` | `validators/negocio.js` (céntimos enteros) | ✅ `admin-negocio` › canchas |
| Precio nocturno ≥ diurno; nombre único sin distinguir mayúsculas | `canchaEsquema`, índice `lower(nombre)` | ✅ `admin-negocio`, `esquema` |
| No se desactiva una cancha con reservas futuras activas | `services/canchas.js` | ✅ `admin-negocio` › canchas |
| Cambiar precios no altera reservas existentes | cada reserva guarda `precio_total` | ✅ `admin-negocio` › canchas |

## §5 Disponibilidad

| Regla | Dónde | Prueba |
|---|---|---|
| Disponibles = horario − bloqueos − reservas activas − horas pasadas, bloques de 1 h | `services/disponibilidad.js` (`calcularBloques`, función pura) | ✅ `disponibilidad` |
| Estados libre / en proceso / ocupado / no disponible | `calcularBloques` | ✅ `disponibilidad`, `disponibilidad-web` |
| Nunca se muestran nombre ni celular de quien reservó (ni en HTML, ni en JSON, ni en Socket.IO) | consultas sin datos personales | ✅ `disponibilidad-web`, `tiempo-real` |
| Fecha entre hoy y hoy + ventana; fechas imposibles y años absurdos rechazados | `fechaDentroDeVentana`, `parsearFecha` | ✅ `disponibilidad`, `tiempo` |
| Hoy: inicio ≥ ahora + 30 min | `MINUTOS_ANTICIPACION` | ✅ `disponibilidad`, `reservas` |
| Todo en `America/Lima` (el servidor de AWS está en UTC) | `config/tiempo.js` | ✅ `tiempo`, `disponibilidad` |

## §6 Reserva, pago y expiración

| Regla | Dónde | Prueba |
|---|---|---|
| 1 a 3 horas consecutivas, dentro del horario (no cruza el cierre) | `prepararReserva` | ✅ `reservas` › reglas |
| Total y adelanto calculados por el servidor (día/noche por hora, redondeo al céntimo) | `services/precios.js` | ✅ `precios-transiciones` |
| El cliente elige pagar el adelanto o todo; el monto sale del servidor y se devuelve con la misma regla | `crearReserva`, `confirmarEsquema` | ✅ `reservas` › flujo |
| "Acepto las condiciones" obligatorio | `confirmarEsquema` | ✅ `reservas` › flujo |
| Clave de idempotencia; botón desactivado | `crearReserva`, `public/js/un-envio.js` | ✅ `reservas` › idempotencia y concurrencia |
| Con adelanto → `PENDIENTE_PAGO` con `expira_en`; sin adelanto → `CONFIRMADA` | `crearReserva` | ✅ `reservas` › flujo |
| Horas intermedias ocupadas o bloqueadas → rechazo | `verificarRangoLibre` | ✅ `reservas` › reglas |
| Máx. 2 reservas futuras activas y 1 pendiente de pago por cliente | `crearReserva` + índice único parcial | ✅ `reservas`, `esquema` |
| Precio cambiado desde el resumen → se muestra el nuevo y se reconfirma | `ErrorPrecioCambiado` | ✅ `reservas` › idempotencia y precio |
| Número de operación: dígitos, único en el sistema, solo si sigue pendiente y no venció | `services/pagos.js` | ✅ `pagos` |
| Pago recibido → confirmada; no encontrado + motivo → rechazada (libera el horario) | `confirmarPago`, `rechazarPago` | ✅ `pagos` › verificación |
| `EN_VERIFICACION` no expira | `expirarVencidas` | ✅ `pagos` › expiración |
| Proceso cada 60 s + expiración dentro de cada intento de reserva | `jobs/expiracion.js`, `crearReserva` | ✅ `pagos`, `reservas` |
| Antiabuso: 3 expiradas en 7 días → 7 días sin reservar; 2 inasistencias → suspendida | `services/expiracion.js`, `marcarNoAsistio` | ✅ `pagos` › antiabuso · `panel-admin` |

## §7 Estados y devoluciones

| Regla | Dónde | Prueba |
|---|---|---|
| Solo `PENDIENTE_PAGO`, `EN_VERIFICACION` y `CONFIRMADA` ocupan el horario | `ESTADOS_ACTIVOS` y la condición de `EXCLUDE` | ✅ `esquema` |
| Transiciones no listadas se rechazan; los finales no cambian | `services/transiciones.js` | ✅ `precios-transiciones`, `pagos` (dos encargados) |
| Completada desde el inicio; no asistió desde inicio + 15 min | `gestion-reservas.js` | ✅ `panel-admin` › reservas del día |
| Cliente cancela hasta N h antes; devolución si ≥ `horas_devolucion` | `politicaCancelacion` | ✅ `reservas` › cancelación |
| Cancelación por el admin con motivo → devolución pendiente si hubo pago; no asistió → sin devolución | `cancelarPorAdmin`, `marcarNoAsistio` | ✅ `panel-admin` |

## §8 Protección contra doble reserva (núcleo distribuido)

| Regla | Dónde | Prueba |
|---|---|---|
| `EXCLUDE USING gist (cancha_id WITH =, rango WITH &&)` sobre reservas activas, `rango` `[inicio, fin)` | `001_esquema.sql` | ✅ `esquema` |
| Violación `23P01` → 409 "Esa hora se acaba de ocupar. Elige otra." | `crearReserva`, `crearReservaManual` | ✅ `reservas`, `panel-admin` |
| **10 reservas simultáneas al mismo horario → exactamente 1 con éxito** | `crearReserva` | ✅ `reservas` › concurrencia |
| 10 `INSERT` simultáneos directos a la base (sin la app) → 1 | restricción `EXCLUDE` | ✅ `esquema` |

## §9 Usuarios y sesiones

| Regla | Dónde | Prueba |
|---|---|---|
| Nombres, celular, correo y contraseña con sus reglas; normalización | `validators/usuarios.js` | ✅ `validaciones-usuarios` |
| bcrypt costo 12; contraseñas nunca devueltas ni registradas | `services/contrasenas.js` | ✅ `autenticacion`, `panel-admin`, `seguridad` |
| Mensaje único de login; 5 intentos → 15 min; límite por IP en `/login` y `/registro` | `verificarCredenciales`, `middlewares/limites.js` | ✅ `autenticacion`, `seguridad` |
| Cookie `httpOnly`, `secure` (producción), `sameSite=lax`, 8 h; ID regenerado al ingresar | `middlewares/sesion.js` | ✅ `autenticacion` · 👁 `Secure` en producción |
| Sesión vencida durante una reserva → login y regreso a la selección | `middlewares/csrf.js` | ✅ `seguridad` › sesión vencida |

## §10–§11 Panel y bitácora

| Regla | Dónde | Prueba |
|---|---|---|
| Hoy, pagos por verificar (contador en vivo), reserva manual, devoluciones, usuarios | `routes/admin.js` | ✅ `panel-admin`, `pagos`, `tiempo-real` |
| Reportes del Dueño: reservas por día, ingresos del mes, ocupación | `services/reportes.js` | ✅ `panel-admin` › reportes |
| Bitácora de solo inserción (la base impide UPDATE y DELETE). Solo la ve el Dueño, en `/admin/bitacora`; no está en el menú | trigger en `001_esquema.sql` | ✅ `esquema`, `panel-admin` |
| Se registran logins de admins, usuarios, contraseñas, pagos, cancelaciones, devoluciones, precios, horarios, bloqueos, configuración y emergencia | `registrarEnBitacora` en cada servicio | ✅ en las pruebas de cada fase |

## §12 Casos límite

| Caso | Prueba |
|---|---|
| Doble clic o dos pestañas → una sola reserva | ✅ `reservas` › idempotencia (5 envíos simultáneos → 1) |
| IDOR: ver o cancelar reservas ajenas cambiando el id | ✅ `reservas` › mis reservas · `pagos` |
| El precio cambia durante el resumen | ✅ `reservas` › precio |
| Cancha desactivada o bloqueo nuevo mientras alguien mira → actualización en vivo | ✅ `tiempo-real` |
| Día cerrado por feriado o mantenimiento: sin horas, solo el motivo, y en vivo | ✅ `disponibilidad`, `disponibilidad-web`, `tiempo-real` |
| Atrás + reenviar → no duplica (POST/redirect/GET + idempotencia) | ✅ `reservas` |
| Cliente suspendido o bloqueado intenta reservar → mensaje claro | ✅ `reservas` › reglas |
| Peticiones directas a la API → mismas validaciones y autorización | ✅ `seguridad` › peticiones directas |
| Reserva que cruza el cierre u hora intermedia ocupada → rechazo | ✅ `reservas` › reglas |
| Errores internos → mensaje amigable; detalle solo en logs | ✅ `seguridad` › errores internos |

## §13 Seguridad general

| Regla | Prueba |
|---|---|
| Consultas parametrizadas (inyección SQL) | ✅ `seguridad` › inyección SQL |
| Salida escapada en EJS (XSS) | ✅ `seguridad` › XSS |
| Helmet con Content-Security-Policy (sin scripts ni estilos en línea; WebSocket solo al mismo servidor) | ✅ `autenticacion`, `tiempo-real` |
| Token CSRF en todos los formularios | ✅ `autenticacion`, `seguridad` |
| Límite de tamaño del cuerpo (10 KB) | ✅ `autenticacion` |
| Secretos solo en variables de entorno; `.env` fuera de git; `.env.example` sin valores reales | 👁 `.gitignore`, `/etc/reservas-canchas/entorno` en el servidor |
| HTTPS obligatorio (Caddy redirige HTTP → HTTPS; HSTS en producción) | 👁 https://canchas-pem.duckdns.org |

## §15 Tiempo real

| Regla | Prueba |
|---|---|
| Sala por `cancha:<id>:<fecha>`; evento `horario:actualizado` con el estado calculado por el servidor | ✅ `tiempo-real` › grilla en vivo |
| Sala `admin` solo para Encargado y Dueño autenticados: `pago:por-verificar` y `reserva:nueva` | ✅ `tiempo-real` › panel en vivo |
| El cliente ve su reserva confirmada / rechazada / expirada sin recargar | ✅ `tiempo-real` |
| 1 instancia; WebSocket a través de Caddy en AWS | 👁 prueba con dos celulares en la URL pública |
