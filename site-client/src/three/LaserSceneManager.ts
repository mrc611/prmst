import * as THREE from 'three';
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js';
import { Showroom } from './Showroom';
import { instanceMachine } from './instanceMachine';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const MODEL_URL = '/store/oree-ph3015.usdz';

const FOV = 30;
const HALF_FOV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const EYE_HEIGHT = 2.55;
const FRONT_Z = 2.2;

function makeShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, 'rgba(20,20,18,0.45)');
  g.addColorStop(0.5, 'rgba(20,20,18,0.18)');
  g.addColorStop(1, 'rgba(20,20,18,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/**
 * USDComposer names every animation track by leaf prim name only, but this USDZ reuses
 * names (Link_000 in two energy chains, Kerf_* copies on both pallets, Mesh0 everywhere).
 * Binding by bare name would stack all duplicates onto the first match. We rename the
 * duplicate nodes uniquely, then re-point each track at the node whose initial transform
 * matches the track's first keyframe.
 */
function prepareMachineTracks(root: THREE.Object3D, clip: THREE.AnimationClip) {
  // The USDC reader currently decodes packed (0, 0, 0) translations on
  // these two tracks as NaNs. The original layer has 14 zero samples.
  for (const track of clip.tracks) {
    if (track.name !== 'N176_CARRIAGE_X_axis.position' &&
        track.name !== 'N259_SLIDING_DOOR_opens_left.position') continue;
    for (let i = 0; i < track.values.length; i += 3) {
      if (Number.isNaN(track.values[i]) && Number.isNaN(track.values[i + 1]) &&
          Number.isNaN(track.values[i + 2])) track.values.fill(0, i, i + 3);
    }
  }

  const byName = new Map<string, THREE.Object3D[]>();
  root.traverse((o) => {
    if (!o.name) return;
    const list = byName.get(o.name);
    if (list) list.push(o);
    else byName.set(o.name, [o]);
  });

  const trackNames = new Set<string>();
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    if (dot > 0) trackNames.add(track.name.slice(0, dot));
  }

  const uniqueName = new Map<THREE.Object3D, string>();
  for (const [name, nodes] of byName) {
    if (nodes.length < 2 || !trackNames.has(name)) continue;
    nodes.forEach((node, i) => {
      uniqueName.set(node, i === 0 ? name : `${name}__m${i + 1}`);
      node.name = uniqueName.get(node)!;
    });
  }
  if (uniqueName.size === 0) return;

  const firstKeyDistance = (node: THREE.Object3D, prop: string, values: Float32Array): number => {
    let a: number[];
    let b: number[];
    if (prop === 'position') { a = node.position.toArray(); b = [values[0], values[1], values[2]]; }
    else if (prop === 'scale') { a = node.scale.toArray(); b = [values[0], values[1], values[2]]; }
    else if (prop === 'quaternion') {
      a = node.quaternion.toArray();
      const dStraight = Math.abs(a[0] * values[0] + a[1] * values[1] + a[2] * values[2] + a[3] * values[3]);
      const dSwap = Math.abs(a[0] * values[3] + a[1] * values[0] + a[2] * values[1] + a[3] * values[2]);
      return 1 - Math.max(dStraight, dSwap);
    } else return Number.POSITIVE_INFINITY;
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  };

  const groups = new Map<string, THREE.KeyframeTrack[]>();
  for (const track of clip.tracks) {
    const list = groups.get(track.name);
    if (list) list.push(track);
    else groups.set(track.name, [track]);
  }

  for (const [trackName, tracks] of groups) {
    if (tracks.length < 2) continue;
    const dot = trackName.lastIndexOf('.');
    const leaf = trackName.slice(0, dot);
    const prop = trackName.slice(dot + 1);
    const nodes = byName.get(leaf);
    if (!nodes || nodes.length < 2) continue;
    const used = new Set<THREE.Object3D>();
    for (const track of tracks) {
      let best: THREE.Object3D | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const node of nodes) {
        if (used.has(node)) continue;
        const d = firstKeyDistance(node, prop, track.values as Float32Array);
        if (d < bestDist) { bestDist = d; best = node; }
      }
      if (best) {
        used.add(best);
        track.name = `${uniqueName.get(best) ?? best.name}.${prop}`;
      }
    }
  }
}

export class LaserSceneManager {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private showroom = new Showroom();
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;
  private shadowTex = makeShadowTexture();
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  private model: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private syncInstances?: () => void;
  private lastTime = -1;
  private clipDuration = 0;
  private target = 0;
  private current = 0;
  private endDistance = 0;
  private heroDistance = 0;
  private heroLift = 0;
  private last = performance.now();
  private raf: number | null = null;
  private disposed = false;
  private ro: ResizeObserver;
  private onProgress: (progress: number) => void;
  private onError: () => void;

  constructor(container: HTMLElement, onProgress: (progress: number) => void, onError: () => void) {
    this.container = container;
    this.onProgress = onProgress;
    this.onError = onError;
    const w = Math.max(container.clientWidth, 320);
    const h = Math.max(container.clientHeight, 320);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#EEEDE8');

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const environment = new RoomEnvironment();
    this.envRT = this.pmrem.fromScene(environment, 0.04);
    environment.dispose();
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.35;

    this.camera = new THREE.PerspectiveCamera(FOV, w / h, .5, 200);
    this.scene.add(this.showroom);
    this.layoutHero();

    this.setupLights();
    this.setupFloor();

    this.motion.addEventListener('change', this.requestFrame);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);

    void this.loadModel();
    this.requestFrame();
  }

  private async loadModel() {
    try {
      const loader = new USDLoader();
      const group = await loader.loadAsync(MODEL_URL);
      if (this.disposed) {
        group.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            const m = o.material as THREE.Material;
            m.dispose();
          }
        });
        return;
      }

      // Authoring layout runs long along +Z (door at +Z end, pallet shuttle toward -Z).
      // Door at +X, exchange extension at -X. The glazed elevation faces +Z.
      const wrapper = new THREE.Group();
      const box = new THREE.Box3().setFromObject(group);
      const center = box.getCenter(new THREE.Vector3());
      group.position.set(-center.x, -box.min.y, -center.z);
      wrapper.add(group);
      wrapper.rotation.y = Math.PI / 2;
      this.scene.add(wrapper);
      this.model = wrapper;

      const clip = group.animations.find((a) => a.name === 'TransformAnimation') ?? group.animations[0];
      if (clip) {
        prepareMachineTracks(group, clip);
        this.clipDuration = clip.duration;
        this.mixer = new THREE.AnimationMixer(group);
        const action = this.mixer.clipAction(clip);
        action.enabled = true;
        action.weight = 1;
        action.play();
      }

      wrapper.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      wrapper.updateMatrixWorld(true);
      this.syncInstances = instanceMachine(wrapper);
      this.applyTimeline(0);
      this.showroom.bakeReflection(this.renderer, wrapper);
      this.requestFrame();
    } catch (error) {
      if (this.disposed) return;
      console.error(error);
      this.onError();
    }
  }

  private applyTimeline(timelineTime: number) {
    if (!this.model) return;
    const t = clamp(timelineTime, 0, this.clipDuration);
    if (t === this.lastTime) return;
    this.lastTime = t;
    this.mixer?.setTime(t);
    this.model.updateMatrixWorld(true);
    this.syncInstances?.();
  }

  // ───────────────────────── Scene setup ─────────────────────────
  private setupLights() {
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#e3e1da', .72));
    const key = new THREE.DirectionalLight('#fffaf2', 1.6);
    key.position.set(-7, 11, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const d = 9;
    Object.assign(key.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: 40 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = .018;
    key.shadow.radius = 5;
    key.target.position.set(0, 0, 0);
    this.scene.add(key, key.target);

    const fill = new THREE.DirectionalLight('#e4e8ee', 0.48);
    fill.position.set(10, 5, 6);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight('#ffffff', 0.8);
    rim.position.set(4, 7, -10);
    this.scene.add(rim);
    const overhead = new THREE.PointLight('#fffdf7', 21, 12);
    overhead.position.set(.9, 4.8, 5);
    this.scene.add(overhead);
  }

  private setupFloor() {
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.ShadowMaterial({ opacity: 0.16, transparent: true })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.receiveShadow = true;
    this.scene.add(shadow);

    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(13, 6.4),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.85 })
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0, 0.003, .78);
    this.scene.add(contact);
  }

  // ───────────────────────── Public API ─────────────────────────
  public setScrollProgress(value: number) {
    const next = clamp(value, 0, 1);
    if (this.target === next) return;
    this.target = next;
    this.requestFrame();
  }

  private layoutHero() {
    const aspect = this.camera.aspect;
    const portrait = 1 - smoothstep(.6, 1.4, aspect);
    const height = Math.max(this.container.clientHeight, 320);
    const lensDistance = lerp(8.65, 6.35, portrait) / (aspect * HALF_FOV);
    this.heroDistance = FRONT_Z + Math.max(15.7, 9700 / height, lensDistance);
    this.heroLift = lerp(.145, .105, portrait) - .075 * (1 - smoothstep(410, 670, height));

    // Fit the entire 10 m machine in the final shot, including its exchange table.
    // The walls stay in place: the camera passes the point where both leave the frustum.
    const halfWidth = lerp(5.92, 5.47, portrait);
    const closest = FRONT_Z + Math.max(10, halfWidth / (aspect * HALF_FOV));
    this.endDistance = Math.min(closest, this.heroDistance * lerp(.76, .88, portrait));
    this.showroom.layout(this.heroDistance, aspect, HALF_FOV, EYE_HEIGHT);
  }

  private resize() {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.layoutHero();
    this.renderer.setSize(w, h);
    this.requestFrame();
  }

  private requestFrame = () => {
    if (this.disposed || this.raf !== null) return;
    this.raf = requestAnimationFrame(this.loop);
  };

  private loop = (now: number) => {
    this.raf = null;
    if (this.disposed) return;
    const reduced = this.motion.matches;
    const dt = clamp((now - this.last) / 1000, 0, .1);
    this.last = now;
    this.current = reduced ? 0 : lerp(this.current, this.target, 1 - Math.exp(-dt * 12));
    if (!reduced && Math.abs(this.target - this.current) < .0001) this.current = this.target;
    this.onProgress(this.current);
    const approach = smoothstep(0, .94, this.current);
    const moving = !reduced && this.current !== this.target;

    if (this.model) {
      // A single level dolly. The default camera points down -Z for the entire shot.
      const distance = lerp(this.heroDistance, this.endDistance, approach);
      const frameHeight = 2 * (distance - FRONT_Z) * HALF_FOV;
      const lift = this.heroLift * (1 - approach) - (EYE_HEIGHT - 1.27) / frameHeight;
      this.camera.position.set(0, EYE_HEIGHT, distance);
      const { width, height } = this.renderer.domElement;
      this.camera.setViewOffset(width, height, 0, -lift * height, width, height);

      // Stop at the end of the opening movement. No cut or pallet swap follows.
      this.applyTimeline(approach * 4.08);
      this.renderer.render(this.scene, this.camera);
      this.container.classList.add('scene-ready');
    }
    if (moving) this.requestFrame();
  };

  public dispose() {
    this.disposed = true;
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.motion.removeEventListener('change', this.requestFrame);
    this.ro.disconnect();
    this.mixer?.stopAllAction();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.showroom.dispose();
    this.shadowTex.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) {
        o.geometry?.dispose();
        const m = o.material;
        const disposeMat = (mat: THREE.Material) => {
          const withMap = mat as THREE.MeshPhysicalMaterial;
          withMap.map?.dispose();
          mat.dispose();
        };
        if (Array.isArray(m)) m.forEach(disposeMat);
        else if (m) disposeMat(m);
      }
    });
    this.renderer.dispose();
    this.container.classList.remove('scene-ready');
    if (this.renderer.domElement.parentNode === this.container) this.container.removeChild(this.renderer.domElement);
  }
}
