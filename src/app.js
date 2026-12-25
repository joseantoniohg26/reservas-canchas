// Configuración de Express: seguridad, sesiones, vistas, rutas y errores.
// No abre ningún puerto: eso lo hace server.js (así las pruebas pueden usar la app).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { esProduccion } from './config/env.js';
import * as formato from './config/formato.js';
import { imagen, recurso } from './config/imagenes.js';
import { obtenerConfiguracion } from './services/configuracion.js';
import { crearMiddlewareSesion } from './middlewares/sesion.js';
import { proteccionCsrf } from './middlewares/csrf.js';
import { cargarUsuario, forzarCambioPassword } from './middlewares/autenticacion.js';
import { avisos } from './middlewares/avisos.js';
import { noEncontrado, manejadorErrores } from './middlewares/errores.js';
import { rutasPublicas, salud } from './routes/publicas.js';
import { rutasAutenticacion } from './routes/autenticacion.js';
import { rutasReservas } from './routes/reservas.js';
import { rutasAdmin } from './routes/admin.js';
import { rutasCanchasPublicas } from './routes/canchas-publicas.js';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {object} [opciones]
 * @param {Function} [opciones.sesion]  middleware de sesión (server.js lo comparte con Socket.IO)
 */
export function crearApp({ sesion = crearMiddlewareSesion() } = {}) {
  const app = express();

  app.set('views', path.join(raiz, 'src', 'views'));
  app.set('view engine', 'ejs');
  app.disable('x-powered-by');
  // Funciones de formato (fechas en Lima, soles) disponibles en todas las vistas.
  app.locals.formato = formato;
  app.locals.imagen = imagen;
  app.locals.recurso = recurso;
  // Caddy (el proxy con HTTPS) va delante: así Express conoce la IP real y que la conexión es HTTPS.
  app.set('trust proxy', 1);

  // Cabeceras de seguridad. La CSP solo permite scripts, estilos y fuentes de nuestro propio
  // dominio: aunque alguien lograra inyectar HTML, el navegador no ejecutaría su código.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        // Socket.IO abre un WebSocket al mismo servidor (ws:// en local, wss:// con HTTPS).
        connectSrc: ["'self'", (req) => `${req.secure ? 'wss' : 'ws'}://${req.headers.host}`],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests: esProduccion ? [] : null,
      },
    },
    strictTransportSecurity: esProduccion ? { maxAge: 180 * 24 * 60 * 60 } : false,
  }));

  app.use(express.static(path.join(raiz, 'public'), { maxAge: '1h' }));
  // Fuentes servidas desde nuestro propio servidor (sin depender de Google Fonts).
  for (const fuente of ['sofia-sans', 'sofia-sans-extra-condensed']) {
    app.use('/fuentes', express.static(path.join(raiz, `node_modules/@fontsource-variable/${fuente}/files`), { maxAge: '30d' }));
  }

  app.get('/salud', salud);

  // Límite de tamaño del cuerpo: nadie puede mandar megas de datos a un formulario.
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(express.json({ limit: '10kb' }));

  app.use(sesion);
  app.use(avisos);
  app.use(proteccionCsrf);
  app.use(cargarUsuario);

  // Datos del complejo disponibles en todas las vistas (nombre, teléfono…).
  app.use(async (req, res, next) => {
    res.locals.negocio = await obtenerConfiguracion();
    next();
  });

  app.use(forzarCambioPassword);

  app.use(rutasPublicas);
  app.use(rutasCanchasPublicas);
  app.use(rutasAutenticacion);
  app.use(rutasReservas);
  app.use(rutasAdmin);

  app.use(noEncontrado);
  app.use(manejadorErrores);

  return app;
}
