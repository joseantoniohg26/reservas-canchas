// Imágenes del complejo. Si el archivo existe en public/img/, la página lo usa;
// si no, se muestra una versión sin imagen. Así se pueden cambiar sin tocar código.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CARPETA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'img');
const EXTENSIONES = ['svg', 'webp', 'jpg', 'jpeg', 'png'];

/** imagen('portada') → "/img/portada.jpg", o null si no hay ninguna. */
export function imagen(nombre) {
  const extension = EXTENSIONES.find((e) => existsSync(path.join(CARPETA, `${nombre}.${e}`)));
  return extension ? `/img/${nombre}.${extension}` : null;
}

export const FOTO_POR_TIPO = { FUTBOL_5: 'futbol5', FUTBOL_7: 'futbol7', VOLEY: 'voley' };
