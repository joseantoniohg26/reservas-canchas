// Páginas del cliente. Las reservas llegan en la Fase 5.
import { Router } from 'express';
import { requiereRol } from '../middlewares/autenticacion.js';

export const rutasCliente = Router();

rutasCliente.get('/mis-reservas', requiereRol('CLIENTE'), (req, res) => {
  res.render('mis-reservas', { titulo: 'Mis reservas' });
});
