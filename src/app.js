// Configuración de Express: vistas, archivos estáticos, rutas y errores.
// No abre ningún puerto: eso lo hace server.js (así las pruebas pueden usar la app).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { obtenerConfiguracion } from './services/configuracion.js';
import { rutasPublicas, salud } from './routes/publicas.js';
import { noEncontrado, manejadorErrores } from './middlewares/errores.js';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function crearApp() {
  const app = express();

  app.set('views', path.join(raiz, 'src', 'views'));
  app.set('view engine', 'ejs');
  app.disable('x-powered-by');
  // Caddy (el proxy con HTTPS) va delante: así Express conoce la IP real y que la conexión es HTTPS.
  app.set('trust proxy', 1);

  app.use(express.static(path.join(raiz, 'public'), { maxAge: '1h' }));
  // Fuentes servidas desde nuestro propio servidor (sin depender de Google Fonts).
  app.use('/fuentes/barlow', express.static(path.join(raiz, 'node_modules/@fontsource/barlow/files'), { maxAge: '30d' }));
  app.use('/fuentes/barlow-condensed', express.static(path.join(raiz, 'node_modules/@fontsource/barlow-condensed/files'), { maxAge: '30d' }));

  app.get('/salud', salud);

  // Datos del complejo disponibles en todas las vistas (nombre, teléfono…).
  app.use(async (req, res, next) => {
    try {
      res.locals.negocio = await obtenerConfiguracion();
      next();
    } catch (error) {
      next(error);
    }
  });

  app.use(rutasPublicas);

  app.use(noEncontrado);
  app.use(manejadorErrores);

  return app;
}
