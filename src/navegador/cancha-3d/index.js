// Une la cancha en 3D con la lista de horas de la página. La lista manda: aquí solo se dibuja lo que
// dice, y tocar una franja equivale a tocar esa hora en la lista. Sin WebGL queda la imagen fija.
import { Cancha3D } from './escena.js';

const lienzo = document.getElementById('cancha-3d');
const grilla = document.getElementById('grilla');

function leerHoras() {
  // Las horas que ya pasaron no salen en la lista, pero su franja sigue: la cancha siempre está completa.
  return [...grilla.querySelectorAll('.grilla__item')].map((li) => ({
    hora: Number(li.dataset.hora),
    estado: li.classList.contains('grilla__item--paso') ? 'PASADA' : li.dataset.estado,
    nocturna: li.parentElement.dataset.mitad === 'noche',
    li,
  }));
}

/** Qué parte del dibujo queda a la vista por encima del panel de horas (0 a 1). */
function parteLibre() {
  const tablon = document.querySelector('.tablon');
  const r = lienzo.getBoundingClientRect();
  return tablon ? Math.min(1, Math.max(0.3, (tablon.getBoundingClientRect().top - r.top) / r.height)) : 1;
}

/** Deja que la página atienda un toque antes de seguir preparando el dibujo. */
const respiro = () => new Promise((listo) => { setTimeout(listo); });

async function iniciar() {
  const quieta = window.matchMedia('(prefers-reduced-motion: reduce)');
  await document.fonts.load('800 76px "Mona Sans"').catch(() => {}); // la usan la banderola y el letrero
  let cancha;
  try {
    cancha = new Cancha3D(lienzo, { quieta: quieta.matches, nombre: lienzo.dataset.nombre, parteLibre });
  } catch {
    return; // el equipo no tiene WebGL
  }
  quieta.addEventListener('change', () => { cancha.quieta = quieta.matches; cancha.pedir(); });

  const actualizar = () => {
    const horas = leerHoras();
    if (!horas.length) return;
    const li = grilla.querySelector('.bloque--elegida')?.parentElement;
    cancha.poner(horas.map(({ hora, estado, nocturna }) => ({ hora, estado, nocturna })), {
      conArcos: lienzo.dataset.tipo !== 'VOLEY',
      elegida: li ? Number(li.dataset.hora) : null,
      letrero: li?.querySelector('.bloque__hora').textContent.trim().replace(/\s+/g, ' '),
    });
  };
  await respiro();
  actualizar();
  await respiro();
  await cancha.preparar();
  let pendiente = false;
  new MutationObserver(() => {
    if (pendiente) return;
    pendiente = true;
    queueMicrotask(() => { pendiente = false; actualizar(); });
  }).observe(grilla, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  actualizar(); // por si algo cambió mientras se preparaba

  new ResizeObserver(() => cancha.medir()).observe(lienzo);
  let aLaVista = true;
  const ajustar = () => (aLaVista && !document.hidden ? cancha.andando || cancha.empezar() : cancha.parar());
  new IntersectionObserver(([e]) => { aLaVista = e.isIntersecting; ajustar(); }).observe(lienzo);
  document.addEventListener('visibilitychange', ajustar);

  // ---------- Puntero: mirar alrededor, pasar por encima y elegir ----------
  let toque = null;
  const enlaceDe = (f) => grilla.querySelector(`[data-hora="${f.hora}"] a.bloque--libre`);
  const marcarEncima = (hora) => {
    if (cancha.encima === hora) return;
    cancha.encima = hora;
    cancha.pedir();
  };
  lienzo.addEventListener('pointerdown', (e) => { toque = { x: e.clientX, y: e.clientY, desde: cancha.arrastre, movio: false }; });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') cancha.mouse.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    if (!toque) return;
    if (Math.abs(e.clientX - toque.x) > 7) toque.movio = true;
    if (toque.movio) {
      cancha.arrastre = Math.max(-0.6, Math.min(0.6, toque.desde - ((e.clientX - toque.x) / window.innerWidth) * 1.6));
      cancha.pedir();
    }
  });
  for (const fin of ['pointerup', 'pointercancel']) window.addEventListener(fin, () => { setTimeout(() => { toque = null; }); });
  lienzo.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const f = cancha.franjaEn(e.clientX, e.clientY);
    marcarEncima(f?.hora ?? null);
    lienzo.classList.toggle('escenario__lienzo--mano', Boolean(f && enlaceDe(f)));
  });
  lienzo.addEventListener('pointerleave', () => marcarEncima(null));
  lienzo.addEventListener('click', (e) => {
    if (toque?.movio) return;
    const f = cancha.franjaEn(e.clientX, e.clientY);
    if (f) enlaceDe(f)?.click();
  });
  grilla.addEventListener('pointerover', (e) => marcarEncima(Number(e.target.closest('[data-hora]')?.dataset.hora ?? NaN) || null));
  grilla.addEventListener('pointerleave', () => marcarEncima(null));

  cancha.empezar();
  requestAnimationFrame(() => requestAnimationFrame(() => lienzo.classList.add('escenario__lienzo--listo')));
}

if (lienzo && grilla) iniciar();
