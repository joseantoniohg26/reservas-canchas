// Texturas dibujadas aquí mismo con canvas: no se descarga ninguna imagen.
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';

function lienzo(ancho, alto, dibujar) {
  const c = document.createElement('canvas');
  c.width = ancho;
  c.height = alto;
  dibujar(c.getContext('2d'), ancho, alto);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Hojas cortas de grass sintético, en grises: el color lo pone cada franja. */
export function texturaGrass() {
  const t = lienzo(512, 512, (g, w, h) => {
    g.fillStyle = '#b4b4b4';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i += 1) {
      const gris = 120 + Math.random() * 135;
      g.strokeStyle = `rgba(${gris},${gris},${gris},0.55)`;
      g.lineWidth = 0.8 + Math.random();
      const x = Math.random() * w;
      const y = Math.random() * h;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (Math.random() - 0.5) * 5, y - 3 - Math.random() * 7);
      g.stroke();
    }
  });
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  return t;
}

/** Líneas de cal de toda la cancha; cada franja muestra su pedazo. */
export function texturaLineas(largo, ancho, conArcos) {
  return lienzo(2048, Math.round((2048 * ancho) / largo), (g, w, h) => {
    const m = w / largo; // píxeles por metro
    g.strokeStyle = '#fff';
    g.lineWidth = 0.2 * m;
    const b = 0.55 * m;
    g.strokeRect(b, b, w - 2 * b, h - 2 * b);
    g.beginPath();
    g.moveTo(w / 2, b);
    g.lineTo(w / 2, h - b);
    g.stroke();
    if (!conArcos) return;
    g.beginPath();
    g.arc(w / 2, h / 2, 3.4 * m, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#fff';
    for (const x of [w / 2, 7 * m, w - 7 * m]) {
      g.beginPath();
      g.arc(x, h / 2, 0.28 * m, 0, Math.PI * 2);
      g.fill();
    }
    g.beginPath();
    g.arc(b, h / 2, 6 * m, -Math.PI / 2, Math.PI / 2);
    g.stroke();
    g.beginPath();
    g.arc(w - b, h / 2, 6 * m, Math.PI / 2, -Math.PI / 2);
    g.stroke();
  });
}

/** Pelota clásica: 12 pentágonos negros y 20 hexágonos blancos, con sus costuras. */
export function texturaPelota(ancho = 384) {
  const f = (1 + Math.sqrt(5)) / 2;
  const parches = [];
  // Cada parche es una cara del icosaedro truncado: su centro, dividido por su distancia al centro de la pelota.
  const parche = (p, distancia, negro) => { const n = Math.hypot(...p) * distancia; parches.push([p[0] / n, p[1] / n, p[2] / n, negro]); };
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      for (const p of [[0, a, b * f], [a, b * f, 0], [b * f, 0, a]]) parche(p, 2.327, true);
      for (const p of [[0, a * f, b / f], [b / f, 0, a * f], [a * f, b / f, 0], [a, b, -1], [a, b, 1]]) parche(p, 2.267, false);
    }
  }
  return lienzo(ancho, ancho / 2, (g, w, h) => {
    const imagen = g.createImageData(w, h);
    for (let y = 0; y < h; y += 1) {
      const lat = (y / h) * Math.PI;
      const alto = Math.cos(lat);
      const radio = Math.sin(lat);
      for (let x = 0; x < w; x += 1) {
        const lon = (x / w) * Math.PI * 2;
        const px = -Math.cos(lon) * radio;
        const pz = Math.sin(lon) * radio;
        let primero = 0;
        let segundo = 0;
        let negro = false;
        for (const c of parches) {
          const d = px * c[0] + alto * c[1] + pz * c[2];
          if (d > primero) { segundo = primero; primero = d; negro = c[3]; } else if (d > segundo) segundo = d;
        }
        const costura = Math.min(1, (primero - segundo) / 0.007);
        const v = negro ? 20 : 95 + 153 * costura ** 2;
        imagen.data.set([v, v, v, 255], (y * w + x) * 4);
      }
    }
    g.putImageData(imagen, 0, 0);
  });
}

/** Resplandor redondo para los reflectores. */
export function texturaBrillo() {
  return lienzo(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,250,225,1)');
    r.addColorStop(0.18, 'rgba(255,240,190,0.55)');
    r.addColorStop(0.5, 'rgba(255,225,150,0.12)');
    r.addColorStop(1, 'rgba(255,220,140,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
  });
}

/** Piso: claro junto a la cancha y oscuro hacia el monte. */
export function texturaPiso() {
  return lienzo(256, 256, (g) => {
    const r = g.createRadialGradient(128, 128, 40, 128, 128, 128);
    r.addColorStop(0, '#ffffff');
    r.addColorStop(0.55, '#7d857f');
    r.addColorStop(1, '#0a120e');
    g.fillStyle = r;
    g.fillRect(0, 0, 256, 256);
  });
}

/** Malla que rodea la cancha. */
export function texturaMalla() {
  const t = lienzo(64, 64, (g) => {
    g.strokeStyle = '#fff';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(64, 64);
    g.moveTo(64, 0); g.lineTo(0, 64);
    g.stroke();
  });
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  return t;
}

/** Palmeras y monte al fondo, como se ve en Puerto Maldonado. */
export function texturaMonte() {
  let semilla = 7;
  const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647; };
  const t = lienzo(4096, 512, (g, w, h) => {
    g.fillStyle = '#fff';
    g.strokeStyle = '#fff';
    for (let x = -40; x < w + 40; x += 26) {
      const r = 34 + azar() * 62;
      g.beginPath();
      g.arc(x, h - 30 - azar() * 46, r, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 26; i += 1) {
      const x = (i + 0.2 + azar() * 0.6) * (w / 26);
      const alto = 170 + azar() * 190;
      const y = h - alto;
      const inclina = (azar() - 0.5) * 50;
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(x, h);
      g.quadraticCurveTo(x, h - alto / 2, x + inclina, y);
      g.stroke();
      const hojas = 11;
      for (let j = 0; j < hojas; j += 1) {
        const a = Math.PI + (j / (hojas - 1)) * Math.PI + (azar() - 0.5) * 0.15;
        const l = 74 + azar() * 34;
        const fx = x + inclina + Math.cos(a) * l;
        const fy = y + Math.sin(a) * l * 0.55 + 30;
        const cx = x + inclina + Math.cos(a) * l * 0.55;
        const cy = y + Math.sin(a) * l * 0.95 - 8;
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(x + inclina, y);
        g.quadraticCurveTo(cx, cy, fx, fy);
        g.stroke();
        for (let k = 0.15; k <= 1; k += 0.07) {
          const u = 1 - k;
          const px = u * u * (x + inclina) + 2 * u * k * cx + k * k * fx;
          const py = u * u * y + 2 * u * k * cy + k * k * fy;
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + Math.cos(a) * 9, py + 20 * (1 - k * 0.5));
          g.stroke();
        }
      }
    }
  });
  t.wrapS = RepeatWrapping;
  return t;
}

/** Banderola con el nombre del local. */
export function texturaBanderola(nombre) {
  return lienzo(1408, 200, (g, w, h) => {
    g.fillStyle = '#FF5C1F';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#0B1510';
    g.font = '900 128px "Mona Sans", sans-serif';
    g.fontStretch = 'expanded';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(nombre.toUpperCase(), w / 2, h / 2 + 6, w - 90);
  });
}

/** Letrero con la hora, para la franja elegida. */
export function texturaLetrero(texto, familia) {
  return lienzo(512, 160, (g, w, h) => {
    g.fillStyle = '#FFD34A';
    g.beginPath();
    g.roundRect(6, 6, w - 12, h - 44, 56);
    g.fill();
    g.beginPath();
    g.moveTo(w / 2 - 26, h - 40);
    g.lineTo(w / 2, h - 6);
    g.lineTo(w / 2 + 26, h - 40);
    g.fill();
    g.fillStyle = '#0B1510';
    g.font = `800 72px ${familia}`;
    g.fontStretch = 'expanded';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(texto, w / 2, (h - 34) / 2 + 2, w - 60);
  });
}
