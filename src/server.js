// Punto de arranque: crea el servidor HTTP y empieza a escuchar.
// (En la Fase 7 aquí también se conecta Socket.IO.)
import http from 'node:http';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { crearApp } from './app.js';
import { iniciarJobExpiracion } from './jobs/expiracion.js';

const servidor = http.createServer(crearApp());

servidor.listen(env.PORT, () => {
  console.log(`Servidor escuchando en http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

// Cada 60 s: expira reservas no pagadas (sección 6).
const detenerExpiracion = iniciarJobExpiracion();

// systemd envía SIGTERM al reiniciar o desplegar: cerramos ordenadamente.
for (const senal of ['SIGTERM', 'SIGINT']) {
  process.on(senal, () => {
    console.log(`Recibido ${senal}, cerrando…`);
    detenerExpiracion();
    servidor.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}
