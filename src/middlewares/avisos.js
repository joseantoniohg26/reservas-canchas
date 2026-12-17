// Mensajes de una sola vez ("Bienvenido", "Contraseña actualizada"…) que sobreviven
// a la redirección del patrón POST → redirect → GET.
export function avisos(req, res, next) {
  res.locals.aviso = req.session?.aviso ?? null;
  if (req.session?.aviso) {
    delete req.session.aviso;
  }
  req.avisar = (texto) => {
    req.session.aviso = texto;
  };
  next();
}
