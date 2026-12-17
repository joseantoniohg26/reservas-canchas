# Reservas de Canchas Sintéticas

Aplicación web para reservar canchas sintéticas por horas desde cualquier dispositivo, con protección contra reservas cruzadas en la base de datos y actualización en tiempo real. Proyecto del curso **Sistemas Distribuidos** (UNAMAD).

**Estado:** en desarrollo, Fases 1 y 2 de 10 terminadas. Plan y fases en [`docs/PLAN.md`](docs/PLAN.md).

## Documentos

| Archivo | Contenido |
|---|---|
| [`ESPECIFICACION.md`](ESPECIFICACION.md) | Fuente de verdad: reglas del negocio, validaciones, estados y seguridad |
| [`docs/PLAN.md`](docs/PLAN.md) | Fases, calendario, esquema SQL, lista de verificación y guion del video |
| [`docs/GUIA_AWS.md`](docs/GUIA_AWS.md) | Paso a paso en la consola de AWS: servidor, base de datos, dominio y despliegue |

## Tecnologías

Node.js 22 · Express · EJS · Socket.IO · PostgreSQL (`btree_gist`) · AWS (EC2 + RDS for PostgreSQL) · Caddy (HTTPS) · GitHub Actions

## Ejecutar en local

Requisitos: Node.js 22 y PostgreSQL 16 (incluye la extensión `btree_gist`).

1. Crear la base de datos:
   ```bash
   createdb reservas
   ```
2. Copiar `.env.example` como `.env` y completar `DATABASE_URL` y `SESSION_SECRET`.
3. Instalar dependencias:
   ```bash
   npm install
   ```
4. Aplicar migraciones y arrancar:
   ```bash
   npm start
   ```
5. Abrir http://localhost:3000 y http://localhost:3000/salud

| Comando | Qué hace |
|---|---|
| `npm start` | Aplica las migraciones pendientes y arranca el servidor (lo que usa el servidor en AWS) |
| `npm run dev` | Arranca y se reinicia solo al guardar cambios |
| `npm run migrate` | Solo aplica migraciones |
| `npm run seed:admin` | Crea el primer Dueño con `ADMIN_EMAIL` y `ADMIN_PASSWORD` (no hace nada si ya existe) |
| `npm test` | Pruebas automáticas (usan `DATABASE_URL_TEST`, una base aparte) |

## Estructura

```
src/
├── app.js              configuración de Express
├── server.js           arranque HTTP
├── config/             variables de entorno (validadas con zod) y hora de Lima (luxon)
├── db/                 pool de pg, ejecutor de migraciones y archivos SQL
├── middlewares/        sesión, CSRF, roles, límites de peticiones y errores
├── routes/             rutas públicas, de autenticación, del cliente y del panel
├── validators/         reglas de cada formulario (zod)
├── services/           reglas de negocio
└── views/              plantillas EJS
public/                 CSS e imágenes
scripts/                seed:admin
tests/                  pruebas con vitest
```
