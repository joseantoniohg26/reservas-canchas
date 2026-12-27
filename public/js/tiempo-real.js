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
      EN_PROCESO: ['La están pagando', 'proceso'],
      OCUPADO: ['Ocupada', 'ocupado'],
      NO_DISPONIBLE: ['No se alquila', 'no-disponible'],
    };
    const mitad = (h) => (h % 24 < 12 ? 'a.\u00a0m.' : 'p.\u00a0m.');
    const elemento = (etiqueta, clase, texto) => {
      const nodo = document.createElement(etiqueta);
      if (clase) nodo.className = clase;
      if (texto !== undefined) nodo.textContent = texto;
      return nodo;
    };

    const dibujarBloque = (b, anterior) => {
      const [texto, clase] = textos[b.estado];
      const enlace = b.estado === 'LIBRE' && reservable;
      const item = elemento('li', `grilla__item${b.motivo === 'pasado' ? ' grilla__item--paso' : ''}`);
      item.dataset.hora = b.hora;
      item.dataset.estado = b.estado;
      const caja = elemento(enlace ? 'a' : 'div', `bloque bloque--${clase}`);
      if (enlace) caja.href = `/reservar?cancha=${canchaId}&fecha=${fecha}&inicio=${b.hora}`;
      if (anterior && anterior !== b.estado) caja.classList.add('bloque--cambio');
      const hora = elemento('span', 'bloque__hora', `${b.hora % 12 || 12}:00 `);
      hora.append(elemento('small', '', mitad(b.hora)));
      caja.append(hora, elemento('span', 'bloque__estado', b.motivo === 'pasado' ? 'Ya pasó' : texto));
      if (b.estado === 'LIBRE') {
        caja.append(elemento('span', 'bloque__precio', `S/\u00a0${b.precio.replace(/\.00$/, '')}`));
      }
      item.append(caja);
      return item;
    };

    /** Las horas de día van en una mitad de la cancha y las de noche en la otra. */
    const dibujarTodo = (bloques) => {
      for (const lista of grilla.querySelectorAll('[data-mitad]')) {
        lista.replaceChildren(...bloques
          .filter((b) => b.nocturna === (lista.dataset.mitad === 'noche'))
          .map((b) => dibujarBloque(b)));
      }
    };

    const dibujarPasadas = (bloques) => {
      const ultima = bloques.findLast((b) => b.motivo === 'pasado');
      const aviso = document.getElementById('ya-paso');
      aviso.hidden = !ultima;
      if (!ultima) return;
      const desde = (ultima.hora + 1) % 12 || 12;
      const texto = ultima.hora === 23 ? 'la medianoche' : `${desde === 1 ? 'la' : 'las'} ${desde}\u00a0${mitad(ultima.hora + 1)}`;
      aviso.querySelector('span').textContent = texto;
    };

    const sinEspacios = (nodo) => nodo.textContent.replace(/\s/g, '');

    const dibujar = (datos) => {
      if (!datos.inactiva && !datos.abierto) {
        // El dueño cerró el día: la página se pide de nuevo, sin horas y con el motivo.
        return window.location.replace(`/canchas/${canchaId}?fecha=${fecha}`);
      }
      if (datos.inactiva) {
        grilla.replaceChildren(elemento('p', 'alerta alerta--info', 'Esta cancha ya no se alquila.'));
        anunciar('Este día ya no hay horas para reservar.');
        grilla.dispatchEvent(new CustomEvent('grilla:cambio'));
        return;
      }
      const actuales = [...grilla.querySelectorAll('[data-hora]')];
      const mismasHoras = actuales.length === datos.bloques.length
        && actuales.every((li, i) => Number(li.dataset.hora) === datos.bloques[i].hora);
      dibujarPasadas(datos.bloques);
      if (!mismasHoras) {
        // Cambió el horario de atención, o el día estaba cerrado y ahora abre.
        if (!grilla.querySelector('[data-mitad]')) return window.location.reload();
        dibujarTodo(datos.bloques);
        anunciar('Las horas se actualizaron.');
        grilla.dispatchEvent(new CustomEvent('grilla:cambio'));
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
      if (cambios) {
        anunciar('Las horas se actualizaron.');
        grilla.dispatchEvent(new CustomEvent('grilla:cambio'));
      }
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

  // ---------- Día cerrado: si el dueño lo abre o cambia el motivo, la página se pide de nuevo ----------
  const cerrado = document.querySelector('[data-dia-cerrado]');
  if (cerrado) {
    const { cancha, fecha } = cerrado.dataset;
    socket.on('connect', () => socket.emit('grilla:unirse', { canchaId: Number(cancha), fecha }));
    socket.on('horario:actualizado', () => window.location.replace(`/canchas/${cancha}?fecha=${fecha}`));
  }

  // ---------- Detalle de una reserva del cliente ----------
  const detalle = document.querySelector('[data-reserva-id]');
  if (detalle) {
    const url = `/mis-reservas/${detalle.dataset.reservaId}`;
    const mostrarCambio = () => {
      anunciar('Tu reserva cambió de estado.');
      setTimeout(() => window.location.assign(url), 800);
    };
    socket.on('reserva:actualizada', ({ reservaId }) => {
      if (String(reservaId) === detalle.dataset.reservaId) mostrarCambio();
    });

    // Los avisos que salieron sin conexión se pierden: se compara con el estado que tiene el servidor.
    // Si no cambió, no se toca la página (el cliente puede estar escribiendo su número de operación).
    const ponerAlDia = async () => {
      try {
        const respuesta = await fetch(url, { cache: 'no-store' });
        if (!respuesta.ok) return;
        const pagina = new DOMParser().parseFromString(await respuesta.text(), 'text/html');
        const estado = pagina.querySelector('[data-reserva-id]')?.dataset.reservaEstado;
        if (estado && estado !== detalle.dataset.reservaEstado) mostrarCambio();
      } catch {
        // Sin internet: se reintenta solo al reconectar.
      }
    };
    socket.on('connect', ponerAlDia);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ponerAlDia(); });
    setInterval(() => { if (!document.hidden) ponerAlDia(); }, 60_000);
  }

  // ---------- Panel: contador de pagos por verificar ----------
  socket.on('pagos:pendientes', ({ total }) => {
    for (const contador of document.querySelectorAll('[data-contador-pagos]')) {
      contador.textContent = total;
      contador.hidden = total === 0 && contador.dataset.contadorPagos !== 'siempre'; // en el inicio del panel se ve el 0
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
