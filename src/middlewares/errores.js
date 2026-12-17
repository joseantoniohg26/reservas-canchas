// Manejo de errores: el usuario ve un mensaje amigable; el detalle va solo al log.

export function noEncontrado(req, res) {
  res.status(404).render('error', {
    titulo: 'Página no encontrada',
    mensaje: 'La página que buscas no existe o fue movida.',
  });
}

// Express reconoce un manejador de errores porque recibe 4 argumentos.
// eslint-disable-next-line no-unused-vars
export function manejadorErrores(error, req, res, next) {
  console.error(`[${req.method} ${req.originalUrl}]`, error);
  if (res.headersSent) {
    return;
  }
  res.status(500).render('error', {
    titulo: 'Algo salió mal',
    mensaje: 'Tuvimos un problema al procesar tu solicitud. Intenta de nuevo en unos minutos.',
  });
}
