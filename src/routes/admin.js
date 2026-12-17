// Panel administrativo. Las secciones se completan en las Fases 3 y 8.
import { Router } from 'express';
import { requiereRol } from '../middlewares/autenticacion.js';

export const rutasAdmin = Router();

rutasAdmin.use('/admin', requiereRol('ENCARGADO', 'DUENO'));

rutasAdmin.get('/admin', (req, res) => {
  res.render('admin/inicio', { titulo: 'Panel' });
});
