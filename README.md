# Reservas de Canchas Sintéticas

Aplicación web para reservar canchas sintéticas por horas desde cualquier dispositivo, con **protección contra reservas cruzadas en la base de datos** y **actualización en tiempo real**. Proyecto del curso **Sistemas Distribuidos** (UNAMAD).

**Aplicación publicada:** https://canchas-pem.duckdns.org (AWS: EC2 + RDS for PostgreSQL)

## Qué hace

| Rol | Puede |
|---|---|
| **Visitante** | Ver canchas, precios y la grilla de disponibilidad en vivo |
| **Cliente** | Registrarse, reservar de 1 a 3 horas, pagar el adelanto o el total con Yape (número de operación), ver y cancelar sus reservas |
| **Encargado** | Reservas del día (completada, no asistió, cancelar), verificar pagos, reserva manual, devoluciones, gestionar clientes |
| **Dueño** | Todo lo anterior + canchas, precios, horarios, bloqueos, configuración, encargados y dueños, reportes y bitácora |

## El núcleo distribuido

Varios clientes, en distintos dispositivos, compiten por los mismos horarios:

1. **La base de datos garantiza que nunca existan dos reservas cruzadas**, con una restricción `EXCLUDE USING gist (cancha_id WITH =, rango WITH &&)` sobre las reservas activas ([`001_esquema.sql`](src/db/migraciones/001_esquema.sql)). Funciona aunque haya varias instancias del servidor.
2. Cada reserva se crea en **una transacción** que expira las pendientes vencidas, toma un candado `SELECT … FOR UPDATE` sobre la cancha y el cliente, valida todas las reglas e inserta ([`reservas.js`](src/services/reservas.js)). Si dos peticiones chocan, la segunda recibe **409: "Este horario acaba de ser reservado por otra persona"**.
3. Tras cada `COMMIT`, el servidor recalcula la grilla y la **difunde por Socket.IO** a todos los que miran esa cancha y fecha ([`sockets/index.js`](src/sockets/index.js)). El navegador solo la dibuja.
4. **Prueba automatizada:** 10 reservas simultáneas a la misma hora → exactamente 1 éxito ([`reservas.test.js`](tests/reservas.test.js)); 10 `INSERT` directos a la base → 1 ([`esquema.test.js`](tests/esquema.test.js)).

```
 Celulares / laptop ── HTTPS + WebSocket ──► Caddy (certificado automático)
                                               │
                                               ▼
                                   EC2: Node 22 · Express · EJS · Socket.IO · expiración cada 60 s
                                               │  TLS verificado
                                               ▼
                                   RDS PostgreSQL 16 (red privada) · EXCLUDE · sesiones · bitácora
 GitHub (push a main) ── GitHub Actions: pruebas → si pasan, despliegue por SSH
```

## Tecnologías

Node.js 22 · Express 5 · EJS · Socket.IO · PostgreSQL (`btree_gist`) · node-postgres · zod · Luxon (`America/Lima`) · bcrypt · express-session + connect-pg-simple · Helmet · express-rate-limit · Vitest · AWS (EC2 + RDS) · Caddy · GitHub Actions

## Documentos

| Archivo | Contenido |
|---|---|
| [`ESPECIFICACION.md`](ESPECIFICACION.md) | Fuente de verdad: reglas del negocio, validaciones, estados y seguridad |
| [`docs/VERIFICACION.md`](docs/VERIFICACION.md) | Cada regla de la especificación → dónde está implementada → qué prueba la comprueba |
| [`docs/PLAN.md`](docs/PLAN.md) | Fases, decisiones, esquema SQL, lista de verificación y guion del video |
| [`docs/GUIA_AWS.md`](docs/GUIA_AWS.md) | Despliegue paso a paso en la consola de AWS |

## Ejecutar en local

Requisitos: Node.js 22 y PostgreSQL 16 (incluye `btree_gist`).

1. Crear las bases de desarrollo y de pruebas:
   ```bash
   createdb reservas && createdb reservas_test
   ```
2. Copiar `.env.example` como `.env` y completar `DATABASE_URL`, `DATABASE_URL_TEST`, `SESSION_SECRET`, `ADMIN_EMAIL` y `ADMIN_PASSWORD`.
3. Instalar dependencias:
   ```bash
   npm install
   ```
4. Arrancar (aplica las migraciones solo):
   ```bash
   npm start
   ```
5. Crear el primer Dueño:
   ```bash
   npm run seed:admin
   ```
6. Abrir http://localhost:3000

| Comando | Qué hace |
|---|---|
| `npm start` | Aplica las migraciones pendientes y arranca el servidor |
| `npm run dev` | Arranca y se reinicia solo al guardar cambios |
| `npm run migrate` | Solo aplica migraciones |
| `npm run cancha-3d` | Vuelve a empaquetar la cancha en 3D (solo si cambias `src/navegador/cancha-3d/`) |
| `npm test` | Todas las pruebas automáticas (usan `DATABASE_URL_TEST`, una base aparte) |
| `npm run seed:admin` | Crea el primer Dueño (no hace nada si ya existe) |
| `npm run admin:recuperar -- --email=…` | Emergencia: contraseña temporal para un Dueño que la olvidó (solo desde el servidor) |

En el servidor de AWS los mismos comandos se ejecutan con las variables del servicio: `sudo reservas seed:admin` y `sudo reservas admin:recuperar -- --email=…`.

## Estructura

```
src/
├── app.js              configuración de Express (seguridad, sesiones, rutas)
├── server.js           arranque: HTTP + Socket.IO + proceso de expiración
├── config/             variables de entorno (zod), hora de Lima (luxon) y formatos
├── db/                 pool de pg, ejecutor de migraciones y archivos SQL
├── middlewares/        sesión, CSRF, roles, límites de peticiones y errores
├── validators/         reglas de cada formulario (zod)
├── services/           reglas de negocio: reservas, disponibilidad, pagos, expiración, usuarios, reportes
├── routes/             rutas públicas, de autenticación, del cliente y del panel
├── sockets/            tiempo real con Socket.IO
├── jobs/               expiración automática cada 60 s
├── navegador/          la cancha en 3D (three.js), que se empaqueta en public/js/cancha-3d.js
└── views/              plantillas EJS
public/                 CSS, JavaScript del navegador e imágenes
scripts/                seed:admin, admin:recuperar y scripts del servidor (scripts/aws)
tests/                  pruebas con vitest
.github/workflows/      pruebas y despliegue automático
```

## Seguridad (resumen)

- Consultas siempre parametrizadas · salida escapada en EJS · CSP estricta (sin scripts ni estilos en línea).
- Contraseñas con bcrypt (costo 12) · mensaje único de login · bloqueo de 5 intentos / 15 min · límite por IP.
- Sesiones en PostgreSQL con cookie `httpOnly`, `secure`, `sameSite=lax`, 8 h; el ID se regenera al ingresar.
- Token CSRF en todo formulario · límite de 10 KB por petición · el rol nunca viene del navegador · verificación de propietario (IDOR).
- Secretos solo en variables de entorno; HTTPS obligatorio en producción (HSTS); conexión a RDS por TLS verificado.

Detalle completo, con la prueba que comprueba cada punto, en [`docs/VERIFICACION.md`](docs/VERIFICACION.md).
