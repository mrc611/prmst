import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// A cassette wall, modelled in metres. Its first bay is at the far end of
// the aisle. Merge static parts so every rib and fastener costs one draw together.
function cassetteWall() {
  const parts: THREE.BufferGeometry[] = [];
  function part(geometry: THREE.BufferGeometry, x: number, y: number, z: number, paint: string) {
    const position = geometry.getAttribute('position');
    const base = new THREE.Color(paint);
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const h = y + position.getY(i);
      const depth = z + position.getZ(i);
      // Soft falloff at the skirting and under the overhead tracks.
      const shade = .24 * Math.min(1, depth / 5) + .25 * Math.exp(-h * 1.65);
      const light = 1 - shade + .12 * Math.cos(2.4 * depth - h * 1.26);
      base.toArray(colors, i * 3);
      colors[i * 3] *= light;
      colors[i * 3 + 1] *= light;
      colors[i * 3 + 2] *= light;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry.translate(x, y, z));
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, paint: string, radius = 0) {
    const geometry = radius
      ? new RoundedBoxGeometry(w, h, d, 1, radius)
      : new THREE.BoxGeometry(w, h, d).toNonIndexed();
    part(geometry, x, y, z, paint);
  }
  const enamel = '#dededb';
  const extrusion = '#f6f5f0';
  const joint = '#555653';
  const depth = 8;
  box(.112, 2.6, depth / 2, .12, 5.2, depth, '#9d9e9b');
  for (let row = 0; row < 4; row++) {
    const y = .2 + row * 1.24;
    for (let bay = 0; bay < 5; bay++) {
      const z = .8 + 1.6 * bay;
      box(.05, y + .62, z, .074, 1.195, 1.59, enamel, .012);
      for (let i = -2; i < 3; i++) {
        const seam = z + i * .32;
        box(.013, y + .62, seam, .012, 1.185, .046, '#989995');
        box(-.002, y + .62, seam + .004, .035, 1.18, .032, extrusion, .006);
      }
    }
  }
  for (let i = 0; i <= 4; i++) {
    const y = .2 + i * 1.24;
    box(-.005, y - .039, depth / 2, .045, .023, depth, joint);
    box(-.036, y, depth / 2, .112, .073, depth, extrusion, .008);
  }
  box(.02, .087, depth / 2, .18, .17, depth, '#676865');
  box(-.035, .123, depth / 2, .09, .11, depth, '#b7b7b2');
  for (let bay = 0; bay < 5; bay++) {
    const z = .08 + bay * 1.6;
    box(-.04, 2.6, z, .136, 5.2, .15, extrusion, .014);
    box(-.108, 2.6, z, .007, 5.15, .022, '#b4b5b2');
    box(-.055, .123, z, .16, .245, .19, '#aaa9a5', .01);
    for (let i = 0; i <= 4; i++) {
      const stud = new THREE.CylinderGeometry(.017, .017, .015, 6);
      part(stud.rotateZ(Math.PI / 2).toNonIndexed(), -.117, .26 + 1.18 * i, z, '#747573');
    }
  }
  const geometry = mergeGeometries(parts);
  parts.forEach(part => part.dispose());
  return geometry;
}

function mural() {
  const canvas = document.createElement('canvas');
  const w = canvas.width = 2048;
  const h = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const light = ctx.createRadialGradient(w * .57, h * .37, 10, w / 2, h / 2, .52 * w);
  light.addColorStop(0, '#f9f8f5');
  light.addColorStop(.42, '#e7e6e2');
  light.addColorStop(.83, '#c6c6c4');
  light.addColorStop(1, '#acaba6');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, w, h);
  // Daylight from the high windows falls across the end wall.
  ctx.save();
  ctx.transform(1, 0, -.54, 1, 0, 0);
  ctx.filter = 'blur(18px)';
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = 'rgba(255,255,252,.43)';
    ctx.fillRect(1640 + i * 186, -80, 148, h + 130);
  }
  ctx.restore();
  for (const x of [266, 482, 1566, 1782]) {
    const joint = ctx.createLinearGradient(x - 6, 0, x + 5, 0);
    joint.addColorStop(0, '#56555200');
    joint.addColorStop(.48, '#56555219');
    joint.addColorStop(.58, '#36353235');
    joint.addColorStop(.65, '#ffffffae');
    joint.addColorStop(1, '#ffffff00');
    ctx.fillStyle = joint;
    ctx.fillRect(x - 6, 0, 11, h);
  }
  const foot = ctx.createLinearGradient(0, h - 144, 0, h);
  foot.addColorStop(0, '#413e3700');
  foot.addColorStop(.86, '#413e371b');
  foot.addColorStop(.96, '#413e3730');
  foot.addColorStop(1, '#413e3760');
  ctx.fillStyle = foot;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#82827c';
  ctx.fillRect(0, h - 9, w, 9);
  ctx.fillStyle = '#faf9f2';
  ctx.fillRect(0, h - 8, w, 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, toneMapped: false, fog: false,
  }));
}

// Render the underside of the actual machine into a small reflection map once.
// During the straight approach, the floor samples it along the reflected view ray.
// Mipmaps soften the reflection with distance, without re-drawing the USDZ per frame.
function polishedFloor(reflection: THREE.Texture) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: {
      reflection: { value: reflection },
      strength: { value: 0 },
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
      uniform sampler2D reflection;
      uniform vec2 aisle;
      uniform float strength;
      varying vec3 world;

      float hash(vec2 p) {
        vec3 p3 = fract(p.xyx * .1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x),
                   mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
      }
      void main() {
        vec2 p = world.xz;
        float grain = noise(p * 6.) * .25 + noise(p * 1.3) * .4 + noise(p * 24.) * .16;
        float fine = hash(floor(p * 185.));
        float distanceFromWall = length(max(vec2(aisle.x - abs(p.x), aisle.y - p.y), 0.));
        float shade = .17 * exp(-distanceFromWall * 1.1) + .28 * exp(-distanceFromWall * 12.);
        float cove = .085 * exp(-abs(p.y + 6.) * .48);
        float sun = p.x - .42 * (p.y + 6.);
        float daylight = smoothstep(-8., -3., sun) * (.075 + .048 * cos(sun * 3.));
        vec3 surface = vec3(.72, .708, .682) + (grain - .4) * .068 + (fine - .5) * .024
                     - shade - cove + daylight;
        // Saw cuts in the concrete, with a bright chamfer on one edge.
        vec2 tile = p / 4. + vec2(.5, .15);
        vec2 gap = abs(fract(tile + .5) - .5);
        vec2 aa = max(fwidth(tile), vec2(.0001));
        vec2 lines = 1. - smoothstep(vec2(0.), aa + .0007, gap);
        surface -= .096 * max(lines.x, lines.y);

        vec3 ray = world - cameraPosition;
        vec3 mirrored = world + vec3(ray.x, -ray.y, ray.z) * ((world.z - 1.95) / max(-ray.z, .1));
        vec2 uv = vec2(mirrored.x / 12. + .5, (mirrored.y + .2) / 3.);
        uv += vec2(grain - .4, fine - .5) * vec2(.008, .01);
        vec4 image = textureLod(reflection, uv, 1.2 + 2.4 * clamp(uv.y, 0., 1.));
        float weight = strength * smoothstep(0., .08, uv.y) * (1. - smoothstep(.14, .97, uv.y));
        surface = surface * (1. - weight * image.a) + image.rgb * weight;
        gl_FragColor = vec4(surface, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(90, 90), material);
}

export class Showroom extends THREE.Group {
  private back = mural();
  private left = new THREE.Mesh(cassetteWall(), new THREE.MeshStandardMaterial({
    vertexColors: true, metalness: .12, roughness: .51, fog: false,
  }));
  private right = this.left.clone();
  private reflection = new THREE.WebGLRenderTarget(512, 128, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: true,
  });
  private floor = polishedFloor(this.reflection.texture);

  constructor() {
    super();
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(0, -.012, 39);
    this.floor.renderOrder = -3;
    this.back.renderOrder = -2;
    this.add(this.back, this.floor, this.left, this.right);
  }

  bakeReflection(renderer: THREE.WebGLRenderer, model: THREE.Group) {
    const camera = new THREE.OrthographicCamera(-6, 6, 2.8, -.2, .1, 20);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    const capture = new THREE.Scene();
    // Use only the model; the floor and wall never enter this pass.
    const previous = renderer.getRenderTarget();
    const previousAlpha = renderer.getClearAlpha();
    const previousShadow = renderer.shadowMap.autoUpdate;
    const parent = model.parent!;
    try {
      capture.add(model);
      capture.add(new THREE.HemisphereLight('#fffefa', '#aaa8a1', 2));
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.reflection);
      renderer.setClearAlpha(0);
      renderer.render(capture, camera);
      this.floor.material.uniforms.strength.value = .25;
    } finally {
      parent.add(model);
      renderer.setRenderTarget(previous);
      renderer.setClearAlpha(previousAlpha);
      renderer.shadowMap.autoUpdate = previousShadow;
    }
  }

  layout(distance: number, aspect: number, halfHeight: number, eyeHeight: number) {
    const halfWidth = distance * halfHeight * aspect;
    const slim = THREE.MathUtils.smoothstep(aspect, .55, 1.35);
    const depth = distance * .73;
    const x = halfWidth * .73 * THREE.MathUtils.lerp(.89, .73, slim);
    // At the viewport edge the wall's upper rail clears the wordmark.
    const y = eyeHeight + x / aspect * THREE.MathUtils.lerp(.85, .76, slim);
    this.left.position.set(-x, 0, distance - depth);
    this.right.position.set(x, 0, distance - depth);
    this.left.scale.set(-1, y / 5.2, depth / 15);
    this.right.scale.set(1, y / 5.2, depth / 15);
    this.back.position.set(0, distance * .38, -6);
    this.back.scale.set(halfWidth * 2.65, distance * .76, 1);
    this.floor.material.uniforms.aisle.value.set(x, distance - depth);
  }

  dispose() {
    this.reflection.dispose();
  }
}
