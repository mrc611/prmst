import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Six-metre steel portal frames. The lighting of the fixed structure is stored
// per vertex so the ribs, flanges, bolts and glazing cost one draw per wall.
function workshopBay(windows: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  function part(geometry: THREE.BufferGeometry, x: number, y: number, z: number, paint: string, pane = false) {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const base = new THREE.Color(paint);
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const h = y + position.getY(i);
      const depth = z + position.getZ(i);
      const seam = Math.abs(depth / 2.8 - Math.round(depth / 2.8)) * 2.8;
      const light = pane
        ? .68 + .36 * Math.min(1, h / 4) + .05 * Math.cos(depth * 2)
        : (1 - .5 * Math.exp(-h * 2) - .18 * Math.min(1, depth / 6))
          * (1 + normal.getY(i) * .32 - normal.getZ(i) * .23)
          * (x > -.06 ? 1 - .46 * Math.exp(-seam * 6) : 1);
      colors.set([base.r * light, base.g * light, base.b * light], i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry.translate(x, y, z));
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, pane = false) {
    part(new THREE.BoxGeometry(w, h, d).toNonIndexed(), x, y, z, color, pane);
  }
  const span = 2.8, depth = 3 * span;
  const white = windows ? '#d9dcdb' : '#f6f5f0';
  const web = windows ? '#88949c' : '#aaaead';
  for (let bay = 0; bay < 3; bay++) {
    const z = (bay + .5) * span;
    const rows = windows ? 2 : 10;
    for (let i = 0; i < rows; i++) {
      const y = .2 + (i + .5) * .65;
      box(.064, y, z, .118, .653, span, '#b9bfc2');
      box(.012, y, z, .05, .634, span - .004, i % 2 ? '#cfd2d1' : '#cdd0cf');
      box(-.017, y - .313, z, .018, .013, span, '#f2f1e9');
    }
    if (windows) {
      // Recessed clerestory, with deep sills and rubber glazing beads.
      box(.096, 4.1, z, .022, 5.2, span, '#f9fdff', true);
      for (let j = -1; j <= 1; j += 2) {
        box(.05, 4.1, z + j * span / 6, .12, 5.2, .058, web);
        box(-.015, 4.1, z + j * span / 6, .012, 5.2, .042, white);
      }
      for (let i = 0; i < 4; i++) {
        const y = 1.53 + 1.42 * i;
        box(.048, y, z, .14, .079, span, '#737d83');
        box(-.026, y, z, .024, .053, span, '#bec6c8');
        box(-.03, y + .026, z, .032, .012, span, '#f8faf9');
      }
      box(-.04, 1.5, z, .22, .038, span, white);
    }
  }
  box(.008, .112, depth / 2, .19, .224, depth, '#85898a');
  box(-.094, .225, depth / 2, .066, .028, depth, white);
  box(-.096, .058, depth / 2, .036, .107, depth, '#585c5c');
  for (let bay = 0; bay < 3; bay++) {
    const z = .08 + bay * span;
    box(-.036, 3.35, z, .07, 6.7, .31, web);
    box(-.113, 3.35, z, .2, 6.7, .036, web);
    box(-.221, 3.35, z, .042, 6.7, .29, white);
    box(-.244, 3.35, z + .138, .008, 6.7, .012, '#fffefa');
    box(-.15, .16, z, .32, .32, .34, '#a3a7a5');
    box(-.15, .026, z, .4, .052, .42, '#5e6263');
    for (const height of [.41, 3.16, 5.42]) {
      box(-.245, height, z, .009, .18, .28, '#c2c6c7');
      for (const dz of [-.09, .09]) {
        for (const dy of [-.05, .05]) {
          const head = new THREE.CylinderGeometry(.017, .017, .023, 6);
          part(head.rotateZ(Math.PI / 2).toNonIndexed(), -.258, height + dy, z + dz, '#777d80');
        }
      }
    }
  }
  const geometry = mergeGeometries(parts);
  parts.forEach(part => part.dispose());
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
}

// View-dependent reflection from one orthographic capture. The grey light map
// stores hemispherical visibility and window penumbra over a 16 × 8 m footprint.
function polishedFloor(reflection: THREE.Texture, light: THREE.Texture, mineral: THREE.Texture) {
  const material = new THREE.ShaderMaterial({
    toneMapped: false,
    uniforms: {
      reflection: { value: reflection },
      irradiance: { value: light },
      concrete: { value: mineral },
      aisle: { value: new THREE.Vector2() },
    },
    vertexShader: `
      varying vec3 world;
      void main() {
        world = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D reflection, irradiance, concrete;
      uniform vec2 aisle;
      varying vec3 world;
      void main() {
        vec2 p = world.xz;
        float grain = texture2D(concrete, p * .117).r - .52;
        float fine = texture2D(concrete, p.yx * .391).r - .52;
        float occlusion = texture2D(irradiance, (p - vec2(0., .5)) * vec2(.0625, -.125) + .5).r;
        float wall = length(max(vec2(aisle.x - abs(p.x), aisle.y - p.y), 0.));
        float shade = .19 * exp(-wall * 1.4) + .22 * exp(-wall * 11.)
                    + .18 * exp(-abs(p.y + 6.) * 1.92);
        // The mullions run in the same direction as the machine's cast shadow.
        vec2 sun = vec2(p.x - p.y * 1.76, p.x) + grain * .028;
        vec2 pane = abs(fract(sun / vec2(3.92, 3.84) + vec2(.11,.12)) - .5);
        vec2 gate = 1. - smoothstep(vec2(.32, .36), vec2(.54, .52), pane);
        float beam = smoothstep(-3., 2., p.x + p.y * .41)
                   * smoothstep(-5., 1., p.y) * (1. - smoothstep(5., 14., p.y))
                   * (.22 + .78 * gate.x) * (.36 + .64 * gate.y);
        vec3 surface = vec3(.445, .464, .475) + grain * .27 + fine * .084 - shade;
        surface += vec3(.32, .29, .241) * beam + .063 * smoothstep(-4., 4., p.x);
        surface *= 1. - .18 * smoothstep(6., 23., p.y);
        // Flush expansion joints, with a bright lip on the polished edge.
        vec2 tile = p / 4. + vec2(.5, .15);
        vec2 aa = max(fwidth(tile), vec2(.0001));
        vec2 gap = abs(fract(tile + .5) - .5);
        vec2 line = 1. - smoothstep(vec2(.0), aa + .0006, gap);
        vec2 lip = 1. - smoothstep(vec2(.0), aa, abs(gap - aa - .0006));
        surface += .025 * max(lip.x, lip.y) - .134 * max(line.x, line.y);

        vec3 ray = world - cameraPosition;
        vec3 mirror = world + vec3(ray.x, -ray.y, ray.z) * ((world.z - 1.98) / max(-ray.z, .1));
        vec2 uv = vec2(mirror.x / 12. + .5, (mirror.y + .2) / 3.);
        uv += vec2(grain, fine) * vec2(.014, .042);
        float height = clamp(uv.y, 0., 1.);
        vec4 image = textureLod(reflection, uv, .85 + 2.85 * height + grain * 2.);
        float weight = .48 * smoothstep(.034, .106, uv.y) * (1. - smoothstep(.1, .95, uv.y));
        surface = surface * (1. - weight * image.a) + image.rgb * weight;
        surface *= .075 + .925 * occlusion;
        gl_FragColor = vec4(surface, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(90, 90), material);
}

export class Showroom extends THREE.Group {
  private left = workshopBay(false);
  private right = workshopBay(true);
  private reflection = new THREE.WebGLRenderTarget(512, 128, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: true,
  });
  private mineral = new THREE.Texture();
  private light = new THREE.Texture();
  private wall = new THREE.Texture();
  private floor = polishedFloor(this.reflection.texture, this.light, this.mineral);
  private back = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    map: this.wall, toneMapped: false,
  }));

  constructor() {
    super();
    this.mineral.wrapS = this.mineral.wrapT = THREE.RepeatWrapping;
    this.mineral.anisotropy = 4;
    this.light.anisotropy = 4;
    this.wall.colorSpace = THREE.SRGBColorSpace;
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(0, 0, 39);
    this.floor.renderOrder = 2;
    this.back.renderOrder = 2;
    this.add(this.back, this.floor, this.left, this.right);
  }

  load() {
    const loader = new THREE.ImageLoader();
    async function read(map: THREE.Texture, url: URL) {
      map.image = await loader.loadAsync(url.href);
      map.needsUpdate = true;
    }
    return Promise.all([
      read(this.mineral, new URL('../assets/mineral.webp', import.meta.url)),
      read(this.light, new URL('../assets/irradiance.webp', import.meta.url)),
      read(this.wall, new URL('../assets/foundry.webp', import.meta.url)),
    ]);
  }

  bakeReflection(renderer: THREE.WebGLRenderer, model: THREE.Group) {
    const camera = new THREE.OrthographicCamera(-6, 6, 2.8, -.2, .1, 20);
    camera.position.set(0, 0, 10);
    const capture = new THREE.Scene();
    const previous = renderer.getRenderTarget();
    const previousAlpha = renderer.getClearAlpha();
    const parent = model.parent!;
    try {
      capture.add(model);
      capture.add(new THREE.HemisphereLight('#fffefa', '#aaa8a1', 2));
      renderer.setRenderTarget(this.reflection);
      renderer.setClearAlpha(0);
      renderer.render(capture, camera);
    } finally {
      parent.add(model);
      renderer.setRenderTarget(previous);
      renderer.setClearAlpha(previousAlpha);
    }
  }

  layout(distance: number, aspect: number, halfHeight: number, eyeHeight: number) {
    const halfWidth = distance * halfHeight * aspect;
    const slim = THREE.MathUtils.smoothstep(aspect, .55, 1.35);
    const depth = distance * .73;
    const x = halfWidth * .73 * THREE.MathUtils.lerp(.927, .765, slim);
    const y = eyeHeight + depth * halfHeight * 1.32;
    this.left.position.set(-x, 0, distance - depth);
    this.right.position.set(x, 0, distance - depth);
    this.left.scale.set(-1, y / 6.7, depth / 15);
    this.right.scale.set(1, y / 6.7, depth / 15);
    const field = (distance + 6) * halfHeight * 2;
    this.back.position.set(0, field * .44, -6);
    const framing = THREE.MathUtils.lerp(1.26, 1.01, THREE.MathUtils.smoothstep(aspect, .94, 1.5));
    this.back.scale.set(field * Math.max(.94, aspect * framing), field * .88, 1);
    this.floor.material.uniforms.aisle.value.set(x, distance - depth);
  }

  dispose() {
    this.light.dispose();
    this.mineral.dispose();
    this.reflection.dispose();
  }
}
