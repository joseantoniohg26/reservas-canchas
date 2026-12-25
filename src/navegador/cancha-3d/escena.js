// Arma la escena, la cámara y el ciclo de dibujo. No sabe nada de reservas: solo recibe las horas y su estado.
import {
  ACESFilmicToneMapping, Color, Fog, Mesh, MeshStandardMaterial, PerspectiveCamera, Raycaster, Scene, SphereGeometry,
  Sprite, SpriteMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { ANCHO, Franjas, LARGO, crearArco, crearMalla } from './campo.js';
import { crearEntorno } from './entorno.js';
import { Jugadores } from './jugadores.js';
import { texturaLetrero, texturaPelota } from './texturas.js';

const RADIO = 0.52;
const suave = (k) => k * k * (3 - 2 * k);

export class Cancha3D {
  constructor(lienzo, { quieta = false, nombre = '', parteLibre = () => 1 } = {}) {
    this.parteLibre = parteLibre;
    this.lienzo = lienzo;
    this.quieta = quieta;
    this.dibujante = new WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: 'high-performance' });
    this.dibujante.toneMapping = ACESFilmicToneMapping;
    this.dibujante.toneMappingExposure = 1.3;
    this.dibujante.shadowMap.enabled = true;
    this.escena = new Scene();
    this.escena.fog = new Fog('#0d2420', 70, 190);
    this.nieblaDia = new Color('#a9c3a4');
    this.nieblaNoche = new Color('#0a1f1c');
    this.camara = new PerspectiveCamera(30, 1, 0.5, 320);
    this.rayo = new Raycaster();
    this.entorno = crearEntorno(this.escena);
    this.franjas = new Franjas(this.escena);
    this.malla = crearMalla(nombre);
    this.escena.add(this.malla);
    this.arcos = [-1, 1].map((s) => {
      const a = crearArco();
      a.position.x = s * (LARGO / 2 - 0.55);
      if (s < 0) a.rotation.y = Math.PI;
      this.escena.add(a);
      return { grupo: a, golpe: 0 };
    });
    const esfera = new SphereGeometry(RADIO, 32, 24);
    const cuero = new MeshStandardMaterial({ map: texturaPelota(), roughness: 0.45 });
    this.pelota = new Mesh(esfera, cuero);
    this.pelota.castShadow = true;
    this.escena.add(this.pelota);
    this.jugadores = new Jugadores(this.escena, esfera, cuero);
    this.letrero = new Sprite(new SpriteMaterial({ transparent: true, depthTest: false }));
    this.letrero.visible = false;
    this.letrero.renderOrder = 5;
    this.escena.add(this.letrero);

    this.noche = 1;
    this.quiereNoche = 1;
    this.t = 0;
    this.prendidoEn = 0.35;
    this.elegida = null;
    this.encima = null;
    this.mouse = new Vector2();
    this.mira = new Vector2();
    this.arrastre = 0;
    this.enfoque = 0;
    this.tiro = { k: 0, de: 0, espera: 1.2 };
    this.caida = null;
    this.proporcion = Math.min(window.devicePixelRatio || 1, window.innerWidth < 800 ? 1.6 : 1.75);
    this.muestras = [];
    this.medir();
  }

  /** @param {{hora:number, estado:string, nocturna:boolean}[]} horas */
  poner(horas, { conArcos, elegida, letrero }) {
    const mismas = this.franjas.lista.length === horas.length && this.franjas.lista.every((f, i) => f.hora === horas[i].hora);
    if (mismas) horas.forEach((h, i) => { this.franjas.lista[i].estado = h.estado; });
    else this.franjas.armar(horas, conArcos);
    this.conArcos = conArcos;
    for (const a of this.arcos) a.grupo.visible = conArcos;
    this.jugadores.acomodar(this.franjas.lista, conArcos);
    if (elegida !== this.elegida) {
      this.elegida = elegida;
      const f = this.franjas.lista.find((x) => x.hora === elegida);
      this.letrero.visible = Boolean(f);
      if (f) {
        const antes = this.quiereNoche;
        this.quiereNoche = f.nocturna ? 1 : 0;
        if (this.quiereNoche && !antes) this.prendidoEn = this.t + 0.45; // recién oscurece y se prenden
        this.letrero.material.map?.dispose();
        this.letrero.material.map = texturaLetrero(letrero, '"Mona Sans", sans-serif');
        this.letrero.material.needsUpdate = true;
        this.caida = { f, t: 0, x: this.pelota.position.x, y: this.pelota.position.y, z: this.pelota.position.z };
      } else this.caida = null;
    }
    this.pedir();
  }

  medir() {
    const { clientWidth: w, clientHeight: h } = this.lienzo;
    if (!w || !h) return;
    this.libre = this.parteLibre();
    this.dibujante.setPixelRatio(this.proporcion);
    this.dibujante.setSize(w, h, false);
    this.camara.aspect = w / h;
    this.encuadrar();
    this.pedir();
  }

  /** Busca la distancia justa para que la cancha entre completa en cualquier forma de pantalla. */
  encuadrar() {
    const a = this.camara.aspect;
    const k = Math.min(1, Math.max(0, (a - 0.8) / 1.4)); // 0: celular, 1: pantalla ancha
    this.ancha = k;
    this.acimut = (1 - k) * -1.24 + k * -0.24;
    this.altura = (1 - k) * 0.55 + k * 0.37;
    this.camara.fov = 46 - k * 14;
    const puntos = [];
    for (const x of [-1, 1]) for (const z of [-1, 1]) puntos.push(new Vector3(x * (LARGO / 2 + 1.2), 0, z * (ANCHO / 2 + 0.4)));
    // `libre` es la parte de arriba que el panel de horas no tapa; la cancha ocupa el resto bajo el título.
    const piso = 1 - 2 * this.libre + 0.03;
    const techo = 1 - 2 * this.libre * (0.44 + (1 - k) * 0.01);
    this.camara.clearViewOffset();
    let cerca = 15;
    let lejos = 220;
    let abajo = 0;
    const p = new Vector3();
    const medidas = (d) => {
      this.distancia = d;
      this.ubicar(0, 0, 0);
      const ps = puntos.map((c) => p.copy(c).project(this.camara).clone());
      return { x: Math.max(...ps.map((q) => Math.abs(q.x))), min: Math.min(...ps.map((q) => q.y)), max: Math.max(...ps.map((q) => q.y)) };
    };
    for (let i = 0; i < 18; i += 1) {
      const d = (cerca + lejos) / 2;
      const r = medidas(d);
      if (r.x < 1.08 - k * 0.12 && r.max - r.min < techo - piso) lejos = d; else cerca = d;
    }
    abajo = medidas(lejos).min;
    const { width, height } = this.dibujante.getSize(new Vector2());
    this.camara.setViewOffset(width, height, -width * 0.05 * k, ((piso - abajo) * height) / 2, width, height);
  }

  ubicar(dx, dy, enfoque) {
    const az = this.acimut + dx;
    const al = this.altura + dy;
    const f = this.franjas?.lista.find((x) => x.hora === this.elegida);
    // Al elegir, la cámara se acerca a esa hora; en celular más, porque la cancha se ve a lo largo.
    const cx = f ? ((f.x0 + f.x1) / 2) * (0.92 - 0.6 * this.ancha) * enfoque : 0;
    const d = this.distancia * (1 - (0.24 - 0.15 * this.ancha) * enfoque);
    this.camara.position.set(cx + Math.sin(az) * Math.cos(al) * d, Math.sin(al) * d, Math.cos(az) * Math.cos(al) * d);
    this.camara.lookAt(cx, 0, 0);
    this.camara.updateMatrixWorld();
    this.camara.updateProjectionMatrix();
  }

  /** Franja que está bajo el puntero, o null. */
  franjaEn(clienteX, clienteY) {
    const r = this.lienzo.getBoundingClientRect();
    this.rayo.setFromCamera(new Vector2(((clienteX - r.left) / r.width) * 2 - 1, 1 - ((clienteY - r.top) / r.height) * 2), this.camara);
    const [toque] = this.rayo.intersectObjects(this.franjas.lista.map((f) => f.suelo), false);
    return toque ? this.franjas.lista[toque.object.userData.indice] : null;
  }

  moverPelota(dt) {
    const b = this.pelota;
    const [a1, a2] = this.jugadores.arqueros;
    if (this.caida) {
      // La pelota vuela a la hora elegida y pica tres veces.
      const c = this.caida;
      c.t += dt;
      const { f } = c;
      const cx = (f.x0 + f.x1) / 2;
      const piso = f.y + RADIO;
      const vuelo = Math.min(1, c.t / 0.75);
      b.position.x = c.x + (cx - c.x) * suave(vuelo);
      b.position.z = c.z + (3.5 - c.z) * suave(vuelo);
      if (vuelo < 1) b.position.y = c.y + (piso - c.y) * vuelo + Math.sin(vuelo * Math.PI) * 6;
      else {
        const s = c.t - 0.75;
        const botes = [[0, 0.6, 2.2], [0.6, 0.4, 0.95], [1, 0.26, 0.35]];
        const bote = botes.find(([desde, dura]) => s >= desde && s < desde + dura);
        b.position.y = piso + (bote ? Math.sin(((s - bote[0]) / bote[1]) * Math.PI) * bote[2] : 0);
      }
      const gira = c.t < 2 ? 5 * (1 - c.t / 2) : 0.35;
      b.rotation.y += dt * gira;
      b.rotation.x += c.t < 2 ? dt * gira : 0;
      for (const j of [a1, a2]) { j.brazosArriba *= 1 - Math.min(1, dt * 4); j.salto = 0; }
      return;
    }
    b.visible = this.conArcos;
    // Los arqueros pelotean de arco a arco: uno patea, el otro ataja.
    const tiro = this.tiro;
    const arqueros = [a1, a2];
    const patea = arqueros[tiro.de];
    const ataja = arqueros[1 - tiro.de];
    if (tiro.espera > 0) {
      tiro.espera -= dt;
      tiro.z ??= 0;
      b.position.lerp(new Vector3(patea.x + (tiro.de ? -0.9 : 0.9), RADIO, patea.z), Math.min(1, dt * 9));
      if (tiro.espera <= 0) { tiro.k = 0; tiro.desdeZ = b.position.z; tiro.z = (Math.random() - 0.5) * 5; tiro.alto = 3 + Math.random() * 4; }
    } else {
      tiro.k += dt / 1.9;
      const k = Math.min(1, tiro.k);
      const x0 = patea.x + (tiro.de ? -0.9 : 0.9);
      const x1 = ataja.x + (tiro.de ? 0.7 : -0.7);
      b.position.set(x0 + (x1 - x0) * k, RADIO + Math.sin(k * Math.PI) * tiro.alto + k * 1.5, tiro.desdeZ + (tiro.z - tiro.desdeZ) * k);
      b.rotation.z -= dt * 9 * (tiro.de ? -1 : 1);
      b.rotation.x += dt * 2;
      if (k === 1) { this.arcos[1 - tiro.de].golpe = 1; tiro.de = 1 - tiro.de; tiro.espera = 1.5; }
    }
    const enVuelo = tiro.espera <= 0;
    arqueros.forEach((j, i) => {
      const recibe = enVuelo && i !== tiro.de;
      const cerca = recibe ? Math.max(0, (tiro.k - 0.55) / 0.45) : 0;
      const z = recibe ? tiro.z : j.z * 0.985;
      j.rapidez = Math.abs(z - j.z) > 0.15 && recibe ? 2 : 0;
      j.z += (z - j.z) * Math.min(1, dt * 3);
      j.fase += dt * (2 + j.rapidez * 3);
      j.brazosArriba += (cerca - j.brazosArriba) * Math.min(1, dt * 9);
      j.salto = Math.sin(Math.min(1, cerca) * Math.PI) * 0.35;
    });
  }

  cuadro(dt) {
    this.t += dt;
    const paso = this.quieta ? 1 : 1 - Math.exp(-dt * 5.5);
    this.noche += (this.quiereNoche - this.noche) * (this.quieta ? 1 : 1 - Math.exp(-dt * 2.6));
    this.entorno.actualizar(this.noche, this.t, this.quieta ? 9 : this.t - this.prendidoEn);
    this.escena.fog.color.lerpColors(this.nieblaDia, this.nieblaNoche, this.noche);
    this.franjas.mover(paso, this.t, this.elegida, this.encima);
    this.moverPelota(this.quieta && this.caida ? 5 : dt);
    this.jugadores.mover(dt);
    this.jugadores.dibujar();
    for (const a of this.arcos) {
      a.golpe *= Math.exp(-dt * 3.2);
      a.grupo.userData.red.scale.x = 1 + a.golpe * 0.32 * Math.cos(this.t * 17);
    }
    this.enfoque += ((this.elegida === null ? 0 : 1) - this.enfoque) * (this.quieta ? 1 : 1 - Math.exp(-dt * 2.4));
    this.mira.lerp(this.mouse, this.quieta ? 1 : 1 - Math.exp(-dt * 3));
    const vaiven = this.quieta ? 0 : Math.sin(this.t * 0.22) * 0.07;
    this.ubicar(vaiven + this.mira.x * 0.12 + this.arrastre, this.mira.y * 0.05, this.enfoque);
    const f = this.letrero.visible && this.franjas.lista.find((x) => x.hora === this.elegida);
    if (f) {
      const alto = this.camara.position.distanceTo(this.letrero.position) * 0.046;
      this.letrero.scale.set(alto * 3.2, alto, 1);
      // En celular la cancha se ve chica y la hora ya está en la barra de abajo.
      this.letrero.material.opacity = this.ancha > 0.35 ? 1 : 0;
      this.letrero.position.set((f.x0 + f.x1) / 2, f.y + 3.6 + alto / 2, 3.5);
    }
    this.dibujante.render(this.escena, this.camara);
  }

  // ---------- Ciclo ----------
  empezar() {
    this.andando = true;
    this.antes = performance.now();
    this.pedir();
  }

  parar() {
    this.andando = false;
    cancelAnimationFrame(this.pedido);
    this.pedido = 0;
  }

  /** En modo quieto solo se dibuja cuando algo cambia. */
  pedir() {
    if (!this.andando || this.pedido) return;
    this.pedido = requestAnimationFrame((ahora) => {
      this.pedido = 0;
      const real = (ahora - this.antes) / 1000;
      this.antes = ahora;
      this.cuadro(Math.min(0.05, Math.max(0.001, real)));
      if (this.quieta) return;
      this.vigilar(real);
      this.pedir();
    });
  }

  /** Compila los materiales sin trabar la página. */
  preparar() {
    return this.dibujante.compileAsync(this.escena, this.camara);
  }

  /** Si el equipo no puede con el dibujo, baja la calidad; si aun así no puede, la deja quieta. */
  vigilar(real) {
    if (real > 0.5) return; // volvió de otra pestaña
    this.muestras.push(real);
    if (this.muestras.length < 20) return;
    const media = this.muestras.slice(5).reduce((a, b) => a + b, 0) / 15;
    this.muestras = [];
    if (media < 0.034) return;
    if (media > 0.15) {
      this.quieta = true; // demasiado lento: ni bajando la calidad alcanza
      this.lienzo.dataset.modo = 'quieto';
    } else if (this.proporcion > 1) {
      this.proporcion = Math.max(1, this.proporcion - 0.4);
      this.medir();
    } else if (this.dibujante.shadowMap.enabled) {
      this.dibujante.shadowMap.enabled = false;
      this.entorno.sombras(false);
      this.escena.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    } else if (media > 0.09) {
      this.quieta = true;
      this.lienzo.dataset.modo = 'quieto';
    }
  }
}
