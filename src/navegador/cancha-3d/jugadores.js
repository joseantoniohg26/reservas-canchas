// Jugadores y arqueros. Todas las piezas iguales se dibujan juntas (InstancedMesh) para que un celular no sufra.
import {
  CapsuleGeometry, Color, CylinderGeometry, Euler, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three';
import { ANCHO, LARGO } from './campo.js';

const MAXIMO = 64;
const ESCALA = 1.42;
const PETO = new Color('#FF5C1F');
const BLANCO = new Color('#F4F6F2');
const ARQUERO_A = new Color('#FFD34A');
const ARQUERO_B = new Color('#39B7D6');
const PIELES = ['#c98d62', '#a86d45', '#8a5636', '#d9a273'].map((c) => new Color(c));
const SHORT = new Color('#14231b');
const PELO = new Color('#1b120d');

const m = new Matrix4();
const local = new Matrix4();
const cuerpo = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const v = new Vector3();
const uno = new Vector3(1, 1, 1);
const escala = new Vector3(ESCALA, ESCALA, ESCALA);
const entre = (a, b) => a + Math.random() * (b - a);

export class Jugadores {
  constructor(escena, geometriaPelota, materialPelota) {
    const mat = () => new MeshStandardMaterial({ roughness: 0.75 });
    const pieza = (geo, porJugador = 1) => {
      const malla = new InstancedMesh(geo, mat(), MAXIMO * porJugador);
      malla.castShadow = true;
      malla.frustumCulled = false;
      malla.count = 0;
      escena.add(malla);
      return malla;
    };
    this.torso = pieza(new CapsuleGeometry(0.2, 0.34, 4, 10));
    this.short = pieza(new CylinderGeometry(0.2, 0.23, 0.26, 10));
    this.cabeza = pieza(new SphereGeometry(0.145, 14, 12));
    this.pelo = pieza(new SphereGeometry(0.152, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45));
    this.piernas = pieza(new CapsuleGeometry(0.075, 0.42, 3, 8).translate(0, -0.26, 0), 2);
    this.brazos = pieza(new CapsuleGeometry(0.055, 0.36, 3, 8).translate(0, -0.2, 0), 2);
    this.piezas = [this.torso, this.short, this.cabeza, this.pelo, this.piernas, this.brazos];
    this.pelotas = new InstancedMesh(geometriaPelota, materialPelota, 24);
    this.pelotas.castShadow = true;
    this.pelotas.frustumCulled = false;
    this.pelotas.count = 0;
    escena.add(this.pelotas);
    this.lista = [];
    this.partidos = [];
    this.arqueros = [
      this.nuevo(-LARGO / 2 + 1, 0, ARQUERO_A, null),
      this.nuevo(LARGO / 2 - 1, 0, ARQUERO_B, null),
    ];
  }

  nuevo(x, z, color, franja) {
    return {
      x, z, color, franja, y: 0, giro: franja ? entre(0, 6) : (x < 0 ? Math.PI / 2 : -Math.PI / 2), fase: entre(0, 6), rapidez: 0, brazosArriba: 0,
      piel: PIELES[Math.floor(Math.random() * PIELES.length)], destino: { x, z }, ritmo: entre(2.4, 3.8),
    };
  }

  /** Un partido por cada franja ocupada. Las que ya estaban siguen jugando. */
  acomodar(franjas, conArcos) {
    const ocupadas = franjas.filter((f) => f.estado === 'OCUPADO');
    const antes = new Map(this.partidos.map((p) => [p.franja.hora, p]));
    const cuantos = ocupadas.length > 10 ? 4 : 6;
    this.partidos = ocupadas.slice(0, 15).map((f) => {
      const previo = antes.get(f.hora);
      if (previo && previo.franja.x0 === f.x0 && previo.franja.x1 === f.x1) {
        previo.franja = f;
        previo.gente.forEach((j) => { j.franja = f; });
        return previo;
      }
      const gente = Array.from({ length: cuantos }, (_, i) => this.nuevo(
        entre(f.x0 + 0.5, f.x1 - 0.5), -ANCHO / 2 + 2 + ((i + 0.5) * (ANCHO - 4)) / cuantos, i % 2 ? BLANCO : PETO, f,
      ));
      return { franja: f, gente, dueno: gente[0], pase: null, espera: entre(1, 2.5), bx: gente[0].x, by: 0, bz: gente[0].z, rueda: 0 };
    });
    this.lista = [...(conArcos ? this.arqueros : []), ...this.partidos.flatMap((p) => p.gente)].slice(0, MAXIMO);
    this.lista.forEach((j, i) => {
      this.torso.setColorAt(i, j.color);
      this.short.setColorAt(i, SHORT);
      this.cabeza.setColorAt(i, j.piel);
      this.pelo.setColorAt(i, PELO);
      for (const k of [0, 1]) {
        this.piernas.setColorAt(i * 2 + k, j.piel);
        this.brazos.setColorAt(i * 2 + k, j.piel);
      }
    });
    for (const p of this.piezas) {
      p.count = this.lista.length * (p === this.piernas || p === this.brazos ? 2 : 1);
      if (p.instanceColor) p.instanceColor.needsUpdate = true;
    }
    this.pelotas.count = this.partidos.length;
  }

  mover(dt) {
    for (const p of this.partidos) {
      const f = p.franja;
      for (const j of p.gente) {
        const dx = j.destino.x - j.x;
        const dz = j.destino.z - j.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.3) {
          j.destino = { x: entre(f.x0 + 0.45, f.x1 - 0.45), z: Math.max(-ANCHO / 2 + 1.4, Math.min(ANCHO / 2 - 1.4, j.z + entre(-7, 7))) };
        }
        const quiere = d < 0.3 ? 0 : j.ritmo;
        j.rapidez += (quiere - j.rapidez) * Math.min(1, dt * 5);
        if (d > 0.01) {
          j.x += (dx / d) * j.rapidez * dt;
          j.z += (dz / d) * j.rapidez * dt;
          let g = Math.atan2(dx, dz) - j.giro;
          g = Math.atan2(Math.sin(g), Math.cos(g));
          j.giro += g * Math.min(1, dt * 7);
        }
        j.fase += dt * (2 + j.rapidez * 2.6);
        j.y = f.y;
      }
      // La pelota va con quien la tiene y cada tanto pasa a otro.
      p.espera -= dt;
      if (!p.pase && p.espera < 0) {
        const otros = p.gente.filter((j) => j !== p.dueno);
        p.pase = { de: { x: p.bx, z: p.bz }, a: otros[Math.floor(Math.random() * otros.length)], k: 0 };
      }
      const alPie = (j) => ({ x: j.x + Math.sin(j.giro) * 0.6, z: j.z + Math.cos(j.giro) * 0.6 });
      if (p.pase) {
        p.pase.k = Math.min(1, p.pase.k + dt * 1.7);
        const fin = alPie(p.pase.a);
        p.bx = p.pase.de.x + (fin.x - p.pase.de.x) * p.pase.k;
        p.bz = p.pase.de.z + (fin.z - p.pase.de.z) * p.pase.k;
        p.by = Math.sin(p.pase.k * Math.PI) * 0.9;
        if (p.pase.k === 1) { p.dueno = p.pase.a; p.pase = null; p.espera = entre(0.8, 2.4); }
      } else {
        const pie = alPie(p.dueno);
        p.bx += (pie.x - p.bx) * Math.min(1, dt * 12);
        p.bz += (pie.z - p.bz) * Math.min(1, dt * 12);
        p.by = 0;
      }
      p.rueda += dt * 7;
    }
  }

  dibujar() {
    this.lista.forEach((j, i) => {
      const paso = Math.min(1, j.rapidez / 3);
      const salto = Math.abs(Math.sin(j.fase)) * 0.09 * paso + (j.salto ?? 0);
      e.set(paso * 0.16, j.giro, 0, 'YXZ');
      cuerpo.compose(v.set(j.x, j.y + salto, j.z), q.setFromEuler(e), escala);
      const poner = (malla, k, x, y, z, rx = 0, rz = 0) => {
        e.set(rx, 0, rz);
        local.compose(v.set(x, y, z), q.setFromEuler(e), uno);
        malla.setMatrixAt(k, m.multiplyMatrices(cuerpo, local));
      };
      poner(this.torso, i, 0, 1.13, 0);
      poner(this.short, i, 0, 0.78, 0);
      poner(this.cabeza, i, 0, 1.63, 0);
      poner(this.pelo, i, 0, 1.65, -0.012, -0.25);
      const s = Math.sin(j.fase) * (0.12 + 0.85 * paso);
      const arriba = j.brazosArriba;
      poner(this.piernas, i * 2, -0.11, 0.72, 0, s);
      poner(this.piernas, i * 2 + 1, 0.11, 0.72, 0, -s);
      poner(this.brazos, i * 2, -0.25, 1.38, 0, -s * 0.9 - arriba * 2.7, -0.2 - arriba * 0.25);
      poner(this.brazos, i * 2 + 1, 0.25, 1.38, 0, s * 0.9 - arriba * 2.7, 0.2 + arriba * 0.25);
    });
    for (const p of this.piezas) p.instanceMatrix.needsUpdate = true;
    this.partidos.forEach((p, i) => {
      e.set(p.rueda, 0, 0);
      m.compose(v.set(p.bx, p.franja.y + p.by + 0.27, p.bz), q.setFromEuler(e), escala.setScalar(0.52));
      this.pelotas.setMatrixAt(i, m);
      escala.setScalar(ESCALA);
    });
    this.pelotas.instanceMatrix.needsUpdate = true;
  }
}
