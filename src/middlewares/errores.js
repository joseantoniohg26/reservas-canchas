// Manejo de errores: el usuario ve un mensaje amigable; el detalle va solo al log.

export function noEncontrado(req, res) {
  res.status(404).render('error', {
    titulo: 'Página no encontrada',
    mensaje: 'La página que buscas no existe o fue movida.',
  });
}

// Errores "del cliente" que Express ya clasifica (cuerpo demasiado grande, JSON mal formado…).
const MENSAJES_4XX = {
  413: 'Los datos enviados son demasiado grandes.',
  400: 'No pudimos entender los datos enviados.',
};

// Express reconoce un manejador de errores porque recibe 4 argumentos.
// eslint-disable-next-line no-unused-vars
export function manejadorErrores(error, req, res, next) {
  const estado = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (estado === 500) {
    // Solo método, ruta y error: nunca el cuerpo de la petición (podría tener contraseñas).
    console.error(`[${req.method} ${req.originalUrl}]`, error);
  }
  if (res.headersSent) {
    return;
  }
  res.status(estado).render('error', {
    titulo: estado === 500 ? 'Algo salió mal' : 'Solicitud no válida',
    mensaje: MENSAJES_4XX[estado]
      ?? (estado === 500
        ? 'Tuvimos un problema al procesar tu solicitud. Intenta de nuevo en unos minutos.'
        : 'No pudimos procesar tu solicitud.'),
  });
}
