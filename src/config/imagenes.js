// Imágenes del complejo. Si el archivo existe en public/img/, la página lo usa;
// si no, se muestra una versión sin imagen. Así se pueden cambiar sin tocar código.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CARPETA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'img');
const EXTENSIONES = ['svg', 'webp', 'jpg', 'jpeg', 'png'];

/** imagen('portada') → "/img/portada.jpg?v=…", o null si no hay ninguna. */
export function imagen(nombre) {
  const extension = EXTENSIONES.find((e) => existsSync(path.join(CARPETA, `${nombre}.${e}`)));
  return extension ? recurso(`/img/${nombre}.${extension}`) : null;
}

export const FOTO_POR_TIPO = { FUTBOL_5: 'futbol5', FUTBOL_7: 'futbol7', VOLEY: 'voley' };

/**
 * recurso('/css/estilos.css') → "/css/estilos.css?v=3f2a9c1b". La versión sale del contenido:
 * al publicar un cambio, la dirección cambia y el navegador no usa la copia vieja guardada.
 */
const versiones = new Map();
export function recurso(ruta) {
  if (!versiones.has(ruta)) {
    const contenido = readFileSync(path.join(CARPETA, '..', ruta));
    versiones.set(ruta, createHash('sha256').update(contenido).digest('hex').slice(0, 8));
  }
  return `${ruta}?v=${versiones.get(ruta)}`;
}
