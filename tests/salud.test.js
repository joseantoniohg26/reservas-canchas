import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { crearApp } from '../src/app.js';
import { reiniciarBD, pool } from './ayudantes/bd.js';

let servidor;
let base;

beforeAll(async () => {
  await reiniciarBD();
  servidor = crearApp().listen(0);
  await new Promise((resolver) => servidor.once('listening', resolver));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

afterAll(async () => {
  await new Promise((resolver) => servidor.close(resolver));
  await pool.end();
});

describe('páginas básicas', () => {
  it('/salud confirma que la base de datos responde', async () => {
    const respuesta = await fetch(`${base}/salud`);
    expect(respuesta.status).toBe(200);
    const cuerpo = await respuesta.json();
    expect(cuerpo.ok).toBe(true);
    expect(cuerpo.bd).toBe('conectada');
    expect(cuerpo.hora_lima).toMatch(/-05:00$/);
  });

  it('la portada muestra el nombre del complejo configurado', async () => {
    const respuesta = await fetch(`${base}/`);
    expect(respuesta.status).toBe(200);
    expect(await respuesta.text()).toContain('Complejo Deportivo');
  });

  it('una ruta inexistente responde 404 con página amigable', async () => {
    const respuesta = await fetch(`${base}/no-existe`);
    expect(respuesta.status).toBe(404);
    expect(await respuesta.text()).toContain('Página no encontrada');
  });

  it('sirve las fuentes desde el propio servidor', async () => {
    const respuesta = await fetch(`${base}/fuentes/barlow-condensed/barlow-condensed-latin-700-normal.woff2`);
    expect(respuesta.status).toBe(200);
  });
});
