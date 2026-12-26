// Lo que rodea a la cancha: cielo, monte, piso y reflectores. `noche` va de 0 (sol) a 1 (reflectores).
import {
  AdditiveBlending, BackSide, BoxGeometry, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Group,
  HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, ShaderMaterial, SphereGeometry, SpotLight, Sprite,
  SpriteMaterial, Vector3,
} from 'three';
import { ANCHO, LARGO } from './campo.js';
import { texturaBrillo, texturaMonte, texturaPiso } from './texturas.js';

const mezcla = (a, b, t) => a + (b - a) * t;

export function crearEntorno(escena) {
  // ---------- Cielo ----------
  const cielo = new Mesh(new SphereGeometry(150, 32, 20), new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { noche: { value: 1 }, tiempo: { value: 0 } },
    vertexShader: 'varying vec3 dir; void main(){ dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 dir; uniform float noche; uniform float tiempo;
      float azar(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        float h = clamp(dir.y * 1.9, 0.0, 1.0);
        vec3 dia = mix(vec3(0.98, 0.78, 0.50), vec3(0.16, 0.47, 0.66), smoothstep(0.0, 0.42, h));
        dia = mix(dia, vec3(0.03, 0.20, 0.36), smoothstep(0.35, 1.0, h));
        vec3 osc = mix(vec3(0.022, 0.085, 0.092), vec3(0.003, 0.010, 0.018), smoothstep(0.02, 0.5, h));
        vec2 q = vec2(atan(dir.x, dir.z) * 60.0, dir.y * 90.0);
        vec2 c = floor(q); float r = azar(c);
        vec2 d = fract(q) - 0.5 - (vec2(azar(c + 3.1), azar(c + 7.7)) - 0.5) * 0.6;
        float e = step(0.955, r) * smoothstep(0.13, 0.0, length(d)) * (0.55 + 0.45 * sin(tiempo * 1.5 + r * 900.0));
        osc += e * smoothstep(0.08, 0.35, h) * vec3(0.85, 0.92, 1.0);
        gl_FragColor = vec4(mix(dia, osc, noche), 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  escena.add(cielo);

  const monte = new Mesh(
    new CylinderGeometry(58, 58, 17, 48, 1, true),
    new MeshBasicMaterial({ map: texturaMonte(), transparent: true, side: BackSide, depthWrite: false }),
  );
  monte.material.map.repeat.set(2.6, 1);
  monte.position.set(4, 7.2, 4);
  escena.add(monte);
  const monteDia = new Color('#2f5f45');
  const monteNoche = new Color('#06201b');

  const piso = new Mesh(new CircleGeometry(58.5, 48), new MeshStandardMaterial({ map: texturaPiso(), color: '#2f4a34', roughness: 1 }));
  piso.rotation.x = -Math.PI / 2;
  piso.position.set(4, -0.72, 4);
  piso.receiveShadow = true;
  escena.add(piso);
  const vereda = new Mesh(new BoxGeometry(LARGO + 9, 0.3, ANCHO + 6), new MeshStandardMaterial({ color: '#2c6a34', roughness: 1 }));
  vereda.position.y = -0.52;
  vereda.receiveShadow = true;
  escena.add(vereda);

  // ---------- Luces ----------
  const ambiente = new HemisphereLight();
  const cieloDia = new Color('#dcefff');
  const cieloNoche = new Color('#6f93b5');
  const suelo = new Color('#35552f');
  const principal = new DirectionalLight();
  principal.castShadow = true;
  principal.shadow.mapSize.set(1024, 1024);
  principal.shadow.camera.left = -28;
  principal.shadow.camera.right = 28;
  principal.shadow.camera.top = 22;
  principal.shadow.camera.bottom = -22;
  principal.shadow.camera.far = 90;
  principal.shadow.bias = -0.0006;
  principal.shadow.normalBias = 0.04;
  const solColor = new Color('#ffdca0');
  const focoColor = new Color('#f3f7ff');
  const solDesde = new Vector3(-30, 24, 10);
  const focoDesde = new Vector3(-10, 34, 20);
  escena.add(ambiente, principal);

  // ---------- Reflectores ----------
  const fierro = new MeshStandardMaterial({ color: '#8d9b93', roughness: 0.5, metalness: 0.5 });
  const brillo = texturaBrillo();
  // Haz de luz: se desvanece hacia abajo y hacia los bordes, para que no parezca un cono sólido.
  const haz = () => new ShaderMaterial({
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { fuerza: { value: 0 } },
    vertexShader: 'varying float a; varying vec3 n; varying vec3 ojo; void main(){ a = uv.y; n = normalize(normalMatrix * normal); vec4 p = modelViewMatrix * vec4(position, 1.0); ojo = normalize(-p.xyz); gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying float a; varying vec3 n; varying vec3 ojo; uniform float fuerza; void main(){ float borde = pow(abs(dot(normalize(n), normalize(ojo))), 2.4); gl_FragColor = vec4(vec3(1.0, 0.94, 0.78), pow(a, 1.7) * borde * fuerza); }',
  });
  const torres = [[-LARGO / 2 - 1.5, -ANCHO / 2 - 3.4], [-LARGO / 6, -ANCHO / 2 - 3.4], [LARGO / 6, -ANCHO / 2 - 3.4], [LARGO / 2 + 1.5, -ANCHO / 2 - 3.4]].map(([x, z], i) => {
    const torre = new Group();
    const alto = 12.5;
    const poste = new Mesh(new CylinderGeometry(0.13, 0.2, alto, 10), fierro);
    poste.position.y = alto / 2;
    torre.add(poste);
    const cabeza = new Group();
    cabeza.position.y = alto;
    const marco = new Mesh(new BoxGeometry(3, 1.5, 0.25), fierro);
    cabeza.add(marco);
    const lampara = new MeshBasicMaterial({ color: '#fff6d8' });
    for (const lx of [-0.95, 0, 0.95]) {
      for (const ly of [-0.35, 0.35]) {
        const l = new Mesh(new CircleGeometry(0.28, 16), lampara);
        l.position.set(lx, ly, 0.14);
        cabeza.add(l);
      }
    }
    cabeza.lookAt(new Vector3(-x * 0.6, -alto, ANCHO * 0.9));
    const halo = new Sprite(new SpriteMaterial({ map: brillo, blending: AdditiveBlending, depthWrite: false, transparent: true }));
    halo.scale.setScalar(9);
    halo.position.set(0, alto, 0.6);
    const cono = new Mesh(new ConeGeometry(7.5, 21, 28, 1, true), haz());
    cono.geometry.translate(0, -10.5, 0);
    cono.position.y = alto;
    cono.quaternion.setFromUnitVectors(new Vector3(0, -1, 0), new Vector3(-x * 0.5, -alto, ANCHO / 2 + 3).normalize());
    torre.add(cabeza, halo, cono);
    torre.position.set(x, -0.6, z);
    const luz = new SpotLight('#fff1cf', 0, 0, 0.62, 0.9, 0);
    luz.position.set(x, alto, z);
    luz.target.position.set(x * 0.45, 0, 2);
    escena.add(torre, luz, luz.target);
    return { lampara, halo, cono, luz, retraso: i * 0.16, prendido: 0 };
  });

  return {
    /** @param {number} noche  @param {number} t segundos  @param {number} desde segundos desde que se prendieron */
    actualizar(noche, t, desde) {
      cielo.material.uniforms.noche.value = noche;
      cielo.material.uniforms.tiempo.value = t;
      monte.material.color.lerpColors(monteDia, monteNoche, noche);
      ambiente.color.lerpColors(cieloDia, cieloNoche, noche);
      ambiente.groundColor.copy(suelo);
      ambiente.intensity = mezcla(1.9, 1.05, noche);
      principal.color.lerpColors(solColor, focoColor, noche);
      principal.position.lerpVectors(solDesde, focoDesde, noche);
      principal.intensity = mezcla(3.4, 2.1, noche);
      for (const torre of torres) {
        // Cada torre prende un poco después que la anterior y parpadea al arrancar.
        const s = desde - torre.retraso;
        const arranque = s < 0 ? 0 : (s < 0.5 ? (Math.sin(s * 46) > 0 ? 0.75 : 0.12) : 1);
        torre.prendido = noche * arranque;
        const v = torre.prendido;
        torre.lampara.color.setRGB(mezcla(0.25, 1, v), mezcla(0.27, 0.95, v), mezcla(0.27, 0.82, v));
        torre.halo.material.opacity = v;
        torre.cono.material.uniforms.fuerza.value = 0.34 * v;
        torre.luz.intensity = 1.9 * v;
      }
    },
    sombras(si) { principal.castShadow = si; },
  };
}
