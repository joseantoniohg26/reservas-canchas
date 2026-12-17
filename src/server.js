// Punto de arranque: crea el servidor HTTP y empieza a escuchar.
// (En la Fase 7 aquí también se conecta Socket.IO.)
import http from 'node:http';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { crearApp } from './app.js';

const servidor = http.createServer(crearApp());

servidor.listen(env.PORT, () => {
  console.log(`Servidor escuchando en http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

// systemd envía SIGTERM al reiniciar o desplegar: cerramos ordenadamente.
for (const senal of ['SIGTERM', 'SIGINT']) {
  process.on(senal, () => {
    console.log(`Recibido ${senal}, cerrando…`);
    servidor.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}
