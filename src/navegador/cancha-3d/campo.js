// La cancha: una franja de grass por hora, los arcos y la malla.
import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
} from 'three';
import { texturaBanderola, texturaGrass, texturaLineas, texturaMalla } from './texturas.js';

export const LARGO = 42;
export const ANCHO = 24;
const ALTO_ARCO = 2.9;
const BOCA = 7;
const FONDO = 1.9;

const VERDES = [new Color('#4f9a3c'), new Color('#3f8431')];
const VERDES_PASADA = VERDES.map((v) => v.clone().multiplyScalar(0.62));
const APAGADO = new Color('#4c5a50');
const FOCO = new Color('#FFBE0A');
const AMBAR = new Color('#E08A1E');
const NEGRO = new Color('#000');

/** Una franja por hora del día. `estado` es el que manda el servidor, o PASADA. */
export class Franjas {
  constructor(escena) {
    this.grupo = new Group();
    this.grass = texturaGrass();
    this.lista = [];
    escena.add(this.grupo);
  }

  armar(horas, conArcos) {
    for (const f of this.lista) {
      this.grupo.remove(f.grupo);
      f.suelo.geometry.dispose();
      f.suelo.material.dispose();
      f.lineas.geometry.dispose();
    }
    this.lineas?.dispose();
    this.lineas = texturaLineas(LARGO, ANCHO, conArcos);
    const materialLineas = new MeshBasicMaterial({ map: this.lineas, transparent: true, opacity: 0.92, depthWrite: false });
    this.materialLineas = materialLineas;
    const w = LARGO / horas.length;
    this.lista = horas.map((h, i) => {
      const x0 = -LARGO / 2 + i * w;
      const caja = new BoxGeometry(w, 0.7, ANCHO);
      const pos = caja.attributes.position;
      const uv = caja.attributes.uv;
      for (let k = 0; k < pos.count; k += 1) uv.setXY(k, (pos.getX(k) + x0) / 5, (pos.getZ(k) + pos.getY(k)) / 5);
      const suelo = new Mesh(caja, new MeshStandardMaterial({ map: this.grass, color: VERDES[i % 2], roughness: 0.95 }));
      suelo.position.y = -0.35;
      suelo.receiveShadow = true;
      suelo.castShadow = true;
      const plano = new PlaneGeometry(w, ANCHO);
      const uvl = plano.attributes.uv;
      for (let k = 0; k < uvl.count; k += 1) uvl.setX(k, (i + uvl.getX(k)) / horas.length);
      const lineas = new Mesh(plano, materialLineas);
      lineas.rotation.x = -Math.PI / 2;
      lineas.position.y = 0.012;
      const grupo = new Group();
      grupo.position.x = x0 + w / 2;
      grupo.add(suelo, lineas);
      this.grupo.add(grupo);
      suelo.userData.indice = i;
      return { ...h, i, x0, x1: x0 + w, grupo, suelo, lineas, base: VERDES[i % 2], y: 0, brillo: new Color(0) };
    });
  }

  /** Acerca cada franja a como debe verse. `paso` va de 0 a 1 (1 = de golpe). */
  mover(paso, t, elegida, encima) {
    for (const f of this.lista) {
      const es = f.hora === elegida;
      const alto = es ? 1.15 : (f.hora === encima && f.estado === 'LIBRE' ? 0.4 : 0);
      f.y += (alto - f.y) * paso;
      f.grupo.position.y = f.y;
      let color = es ? FOCO : f.base;
      if (f.estado === 'NO_DISPONIBLE') color = APAGADO;
      if (f.estado === 'PASADA') color = VERDES_PASADA[f.i % 2];
      f.suelo.material.color.lerp(color, paso);
      const late = 0.35 + 0.25 * Math.sin(t * 2.6);
      const brillo = es ? FOCO : (f.estado === 'EN_PROCESO' ? AMBAR : NEGRO);
      f.brillo.copy(brillo).multiplyScalar(es ? 0.22 : late);
      f.suelo.material.emissive.lerp(f.brillo, paso);
    }
  }
}

function red(puntos) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(puntos, 3));
  return new LineSegments(g, new LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.42 }));
}

/** Arco con su red. Mira hacia -x; el del otro lado se gira. */
export function crearArco() {
  const arco = new Group();
  const blanco = new MeshStandardMaterial({ color: '#f6f8f5', roughness: 0.4 });
  const tubo = (largo, x, y, z, eje, r = 0.11) => {
    const m = new Mesh(new CylinderGeometry(r, r, largo, 10), blanco);
    m.position.set(x, y, z);
    if (eje === 'z') m.rotation.x = Math.PI / 2;
    if (eje === 'x') m.rotation.z = Math.PI / 2;
    m.castShadow = true;
    arco.add(m);
  };
  for (const s of [-1, 1]) {
    tubo(ALTO_ARCO, 0, ALTO_ARCO / 2, (s * BOCA) / 2);
    tubo(FONDO, FONDO / 2, 0.06, (s * BOCA) / 2, 'x', 0.06);
  }
  tubo(BOCA + 0.22, 0, ALTO_ARCO, 0, 'z');
  tubo(BOCA, FONDO, 0.06, 0, 'z', 0.06);

  // La red cae del travesaño hacia atrás con un poco de panza.
  const p = [];
  const nU = 22;
  const nV = 10;
  const tela = (u, v) => [
    FONDO * (1 - (1 - v) ** 1.8) * (0.96 + 0.1 * Math.sin(u * Math.PI)),
    ALTO_ARCO * (1 - v) ** 0.9 - 0.12 * Math.sin(v * Math.PI),
    (u - 0.5) * BOCA,
  ];
  for (let i = 0; i <= nU; i += 1) {
    for (let j = 0; j < nV; j += 1) p.push(...tela(i / nU, j / nV), ...tela(i / nU, (j + 1) / nV));
  }
  for (let j = 0; j <= nV; j += 1) {
    for (let i = 0; i < nU; i += 1) p.push(...tela(i / nU, j / nV), ...tela((i + 1) / nU, j / nV));
  }
  for (const s of [0, 1]) {
    for (let j = 1; j <= nV; j += 1) {
      const [x, y, z] = tela(s, j / nV);
      p.push(0, y, z, x, y, z);
    }
    for (let k = 1; k < 5; k += 1) {
      const x = (FONDO * k) / 5;
      const v = 1 - (1 - x / (FONDO * 0.96)) ** (1 / 1.8);
      p.push(x, 0, (s - 0.5) * BOCA, x, tela(s, v)[1], (s - 0.5) * BOCA);
    }
  }
  arco.userData.red = red(p);
  arco.add(arco.userData.red);
  return arco;
}

/** Malla alta con parantes: atrás y al lado contrario de la cámara. */
export function crearMalla(nombre) {
  const g = new Group();
  const alto = 6.5;
  const textura = texturaMalla();
  const fierro = new MeshStandardMaterial({ color: '#9fb0a5', roughness: 0.5, metalness: 0.4 });
  const x = LARGO / 2 + 4;
  const z = ANCHO / 2 + 2.6;
  const pano = (largo, px, pz, giro) => {
    const t = textura.clone();
    t.repeat.set(largo * 1.3, alto * 1.3);
    const m = new Mesh(new PlaneGeometry(largo, alto), new MeshBasicMaterial({
      map: t, color: '#cfe0d4', transparent: true, opacity: 0.16, side: DoubleSide, depthWrite: false,
    }));
    m.position.set(px, alto / 2, pz);
    m.rotation.y = giro;
    g.add(m);
  };
  const parante = (px, pz) => {
    const m = new Mesh(new CylinderGeometry(0.09, 0.09, alto, 8), fierro);
    m.position.set(px, alto / 2, pz);
    g.add(m);
  };
  const cable = (largo, px, pz, giro, y) => {
    const m = new Mesh(new CylinderGeometry(0.05, 0.05, largo, 6), fierro);
    m.rotation.set(0, 0, Math.PI / 2);
    if (giro) m.rotation.set(Math.PI / 2, 0, 0);
    m.position.set(px, y, pz);
    g.add(m);
  };
  if (nombre) {
    // La banderola del local, amarrada a la malla de atrás.
    const tela = new Mesh(new PlaneGeometry(19, 2.7), new MeshStandardMaterial({ map: texturaBanderola(nombre), roughness: 0.8, side: DoubleSide }));
    tela.position.set(0, 2.5, -z + 0.12);
    tela.receiveShadow = true;
    g.add(tela);
  }
  pano(2 * x, 0, -z, 0);
  pano(2 * z, x, 0, Math.PI / 2);
  for (const y of [alto, 0.4]) {
    cable(2 * x, 0, -z, false, y);
    cable(2 * z, x, 0, true, y);
  }
  for (let i = 0; i <= 8; i += 1) parante(-x + (i * 2 * x) / 8, -z);
  for (let i = 1; i <= 5; i += 1) parante(x, -z + (i * 2 * z) / 5);
  return g;
}
