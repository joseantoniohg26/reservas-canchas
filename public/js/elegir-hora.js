// Elegir una hora en la cancha: la primera pulsación la marca y prepara el botón de la barra;
// la segunda sobre la misma hora (o el botón) abre su resumen. Reservar sigue ocurriendo en el servidor.
(() => {
  // El día elegido siempre a la vista, aunque esté al final de la tira.
  const dias = document.getElementById('dias');
  const activo = dias?.querySelector('.opcion--activa');
  if (activo) dias.scrollLeft = activo.offsetLeft - (dias.clientWidth - activo.offsetWidth) / 2;

  const pasto = document.querySelector('.pasto');
  for (const opcion of document.querySelectorAll('.opcion')) {
    opcion.addEventListener('click', (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) pasto?.classList.add('pasto--cargando');
    });
  }
  // Al volver con "atrás", el navegador puede mostrar la página tal como quedó.
  window.addEventListener('pageshow', () => pasto?.classList.remove('pasto--cargando'));

  const grilla = document.getElementById('grilla');
  const barra = document.getElementById('reserva-fija');
  const boton = barra?.querySelector('.boton');
  if (!grilla || !boton) return;
  const texto = barra.querySelector('.reserva-fija__texto');
  const inicial = { boton: boton.textContent, destino: boton.getAttribute('href') };
  let elegida = null;

  const marcar = (enlace) => {
    grilla.querySelector('.bloque--elegida')?.classList.remove('bloque--elegida');
    enlace?.classList.add('bloque--elegida');
  };

  grilla.addEventListener('click', (e) => {
    const enlace = e.target.closest('a.bloque--libre');
    if (!enlace || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const { hora } = enlace.parentElement.dataset;
    if (hora === elegida) return; // segunda pulsación: sigue el enlace
    e.preventDefault();
    elegida = hora;
    marcar(enlace);
    const cuando = enlace.querySelector('.bloque__hora').textContent;
    barra.classList.remove('reserva-fija--alerta');
    barra.classList.add('reserva-fija--elegida');
    texto.textContent = `${grilla.dataset.dia}, ${cuando} ${enlace.querySelector('.bloque__precio').textContent} la hora`;
    boton.textContent = `Reservar ${cuando}`;
    boton.setAttribute('href', enlace.getAttribute('href'));
  });

  // tiempo-real.js avisa cuando redibujó las horas: la elegida pudo dejar de estar libre.
  grilla.addEventListener('grilla:cambio', () => {
    if (elegida === null) return;
    const enlace = grilla.querySelector(`[data-hora="${elegida}"] a.bloque--libre`);
    marcar(enlace);
    if (enlace) return;
    elegida = null;
    barra.classList.replace('reserva-fija--elegida', 'reserva-fija--alerta');
    texto.textContent = 'Esa hora se acaba de ocupar. Elige otra.';
    boton.textContent = inicial.boton;
    boton.setAttribute('href', inicial.destino);
  });
})();
