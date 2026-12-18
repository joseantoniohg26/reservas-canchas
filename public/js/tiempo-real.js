// Tiempo real en el navegador. Solo DIBUJA lo que manda el servidor; no decide nada.
(() => {
  if (typeof io !== 'function') return; // sin Socket.IO la página sigue funcionando con recargas normales
  const socket = io();

  const anunciar = (texto) => {
    const region = document.getElementById('anuncio-tiempo-real');
    if (region) region.textContent = texto;
  };

  // ---------- Grilla de una cancha ----------
  const grilla = document.getElementById('grilla');
  if (grilla) {
    const canchaId = Number(grilla.dataset.cancha);
    const fecha = grilla.dataset.fecha;
    const reservable = grilla.dataset.reservable === 'si';
    const textos = {
      LIBRE: ['✓', 'Libre', 'libre'],
      EN_PROCESO: ['◷', 'En proceso', 'proceso'],
      OCUPADO: ['✕', 'Ocupado', 'ocupado'],
      NO_DISPONIBLE: ['—', 'No disponible', 'no-disponible'],
    };
    const motivos = { pasado: 'Ya pasó', bloqueado: 'Bloqueado' };
    const hora = (h) => `${String(h).padStart(2, '0')}:00`;
    const elemento = (etiqueta, clase, texto) => {
      const nodo = document.createElement(etiqueta);
      if (clase) nodo.className = clase;
      if (texto !== undefined) nodo.textContent = texto;
      return nodo;
    };

    const dibujarBloque = (b, anterior) => {
      const [icono, texto, clase] = textos[b.estado];
      const enlace = b.estado === 'LIBRE' && reservable;
      const item = elemento('li', 'grilla__item');
      item.dataset.hora = b.hora;
      item.dataset.estado = b.estado;
      const caja = elemento(enlace ? 'a' : 'div', `bloque bloque--${clase}`);
      if (enlace) caja.href = `/reservar?cancha=${canchaId}&fecha=${fecha}&inicio=${b.hora}`;
      if (anterior && anterior !== b.estado) caja.classList.add('bloque--cambio');
      caja.append(elemento('span', 'bloque__hora', hora(b.hora)));
      const detalle = elemento('span', 'bloque__detalle');
      if (b.estado === 'LIBRE') {
        detalle.append(elemento('span', 'bloque__precio', `S/ ${b.precio}${b.nocturna ? ' · noche' : ''}`));
      }
      const estado = elemento('span', 'bloque__estado');
      estado.append(elemento('span', '', icono));
      estado.setAttribute('aria-label', b.motivo ? motivos[b.motivo] : texto);
      estado.append(` ${b.motivo ? motivos[b.motivo] : texto}${enlace ? ' · Reservar' : ''}`);
      detalle.append(estado);
      caja.append(detalle);
      item.append(caja);
      return item;
    };

    socket.on('connect', () => socket.emit('grilla:unirse', { canchaId, fecha }));
    socket.on('horario:actualizado', (datos) => {
      if (datos.canchaId !== canchaId || datos.fecha !== fecha) return;
      if (datos.inactiva || !datos.abierto) {
        grilla.replaceChildren(elemento('li', 'alerta alerta--info',
          datos.inactiva ? 'Esta cancha ya no está disponible.' : 'El complejo no atiende este día.'));
        anunciar('La disponibilidad cambió.');
        return;
      }
      const anteriores = new Map([...grilla.querySelectorAll('[data-hora]')].map((li) => [Number(li.dataset.hora), li.dataset.estado]));
      grilla.replaceChildren(...datos.bloques.map((b) => dibujarBloque(b, anteriores.get(b.hora))));
      anunciar('Los horarios se actualizaron.');
    });
  }

  // ---------- Detalle de una reserva del cliente ----------
  const detalle = document.querySelector('[data-reserva-id]');
  if (detalle) {
    socket.on('reserva:actualizada', ({ reservaId }) => {
      if (String(reservaId) !== detalle.dataset.reservaId) return;
      anunciar('Tu reserva cambió de estado.');
      setTimeout(() => window.location.reload(), 800);
    });
  }

  // ---------- Panel: contador de pagos por verificar ----------
  socket.on('pagos:pendientes', ({ total }) => {
    for (const contador of document.querySelectorAll('[data-contador-pagos]')) {
      contador.textContent = total;
      contador.hidden = total === 0;
    }
    const lista = document.querySelector('[data-pagos-total]');
    if (lista && Number(lista.dataset.pagosTotal) !== total) {
      document.getElementById('pagos-cambiaron')?.removeAttribute('hidden');
    }
  });
  socket.on('reserva:nueva', () => {
    const aviso = document.getElementById('reserva-nueva');
    if (aviso) aviso.hidden = false;
  });
})();
