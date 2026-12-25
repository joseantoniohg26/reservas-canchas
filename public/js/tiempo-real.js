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
      LIBRE: ['Libre', 'libre'],
      EN_PROCESO: ['En proceso', 'proceso'],
      OCUPADO: ['Ocupado', 'ocupado'],
      NO_DISPONIBLE: ['No disponible', 'no-disponible'],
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
      const [texto, clase] = textos[b.estado];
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
      detalle.append(elemento('span', 'bloque__estado', b.motivo ? motivos[b.motivo] : texto));
      if (enlace) detalle.append(elemento('span', 'bloque__accion', 'Reservar'));
      caja.append(detalle);
      item.append(caja);
      return item;
    };

    const sinEspacios = (nodo) => nodo.textContent.replace(/\s/g, '');

    const dibujar = (datos) => {
      if (datos.inactiva || !datos.abierto) {
        grilla.replaceChildren(elemento('li', 'alerta alerta--info',
          datos.inactiva ? 'Esta cancha ya no está disponible.' : 'El complejo no atiende este día.'));
        anunciar('La disponibilidad cambió.');
        return;
      }
      const actuales = [...grilla.querySelectorAll('[data-hora]')];
      const mismasHoras = actuales.length === datos.bloques.length
        && actuales.every((li, i) => Number(li.dataset.hora) === datos.bloques[i].hora);
      if (!mismasHoras) {
        grilla.replaceChildren(...datos.bloques.map((b) => dibujarBloque(b)));
        anunciar('Los horarios se actualizaron.');
        return;
      }
      // Solo se reemplazan las horas que cambiaron: así no se pierde el foco ni un toque a medias.
      let cambios = 0;
      datos.bloques.forEach((b, i) => {
        const nuevo = dibujarBloque(b, actuales[i].dataset.estado);
        if (actuales[i].dataset.estado === b.estado && sinEspacios(actuales[i]) === sinEspacios(nuevo)) return;
        actuales[i].replaceWith(nuevo);
        cambios += 1;
      });
      if (cambios) anunciar('Los horarios se actualizaron.');
    };

    // Pide la grilla actual al servidor. Hace falta porque los avisos que salieron mientras no había
    // conexión se pierden, y porque el paso de la hora (una hora que ya venció) no genera ningún aviso.
    let version = 0;
    const ponerAlDia = async () => {
      version += 1;
      const pedida = version;
      try {
        const respuesta = await fetch(`/api/canchas/${canchaId}/disponibilidad?fecha=${fecha}`, { cache: 'no-store' });
        const datos = respuesta.ok ? await respuesta.json() : null;
        if (pedida !== version) return; // mientras tanto llegó un aviso más nuevo
        if (datos) dibujar(datos);
        else if (respuesta.status === 404) dibujar({ inactiva: true });
        else if (respuesta.status === 400) window.location.assign(`/canchas/${canchaId}`); // ese día ya pasó
      } catch {
        // Sin internet: el aviso de la página ya lo dice, y se reintenta solo.
      }
    };

    const sinConexion = document.getElementById('sin-conexion');
    let esperaAviso;
    socket.on('connect', () => {
      clearTimeout(esperaAviso);
      if (sinConexion) sinConexion.hidden = true;
      socket.emit('grilla:unirse', { canchaId, fecha });
      ponerAlDia();
    });
    socket.on('disconnect', () => {
      // Un corte de un par de segundos no merece asustar a nadie.
      esperaAviso = setTimeout(() => { if (sinConexion) sinConexion.hidden = false; }, 3000);
    });
    socket.on('horario:actualizado', (datos) => {
      if (datos.canchaId !== canchaId || datos.fecha !== fecha) return;
      version += 1;
      dibujar(datos);
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ponerAlDia(); });
    setInterval(() => { if (!document.hidden) ponerAlDia(); }, 60_000);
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
