// Punto de arranque: servidor HTTP + Socket.IO (tiempo real) + proceso de expiración.
import http from 'node:http';
import { Server } from 'socket.io';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { crearApp } from './app.js';
import { iniciarJobExpiracion } from './jobs/expiracion.js';
import { crearMiddlewareSesion } from './middlewares/sesion.js';
import { configurarTiempoReal } from './sockets/index.js';

// Una sola instancia de sesión para Express y Socket.IO: así el WebSocket sabe quién es cada usuario.
const sesion = crearMiddlewareSesion();
const servidor = http.createServer(crearApp({ sesion }));
const io = new Server(servidor);
configurarTiempoReal(io, sesion);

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
    io.close();
    servidor.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}
