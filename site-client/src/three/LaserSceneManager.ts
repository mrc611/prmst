import * as THREE from 'three';
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js';
import { CameraFinish } from './CameraFinish';
import { detailMachine } from './machineFinishes';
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
const OPENING_SECONDS = 4.08;

/**
 * USDComposer names every animation track by leaf prim name only, but this USDZ reuses
 * names (Link_000 in two energy chains, Kerf_* copies on both pallets, Mesh0 everywhere).
 * Binding by bare name would stack all duplicates onto the first match. We rename the
 * duplicate nodes uniquely, then re-point each track at the node whose initial transform
 * matches the track's first keyframe.
 */
function prepareMachineTracks(root: THREE.Object3D, clip: THREE.AnimationClip) {
  // The cut paths are below the sheet throughout this shot. Keep the sample
  // *after* the endpoint too, so scrubbing still interpolates the last pose.
  clip.tracks = clip.tracks.filter(track => !track.name.startsWith('Kerf_'));
  for (const track of clip.tracks) {
    const next = track.times.findIndex(t => t > OPENING_SECONDS);
    if (next >= 0) track.trim(0, track.times[next]);
  }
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
  private showroom: Showroom;
  private finish = new CameraFinish();
  private disposeFinishes?: () => void;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;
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
  private eyeHeight = EYE_HEIGHT;
  private last = performance.now();
  private raf: number | null = null;
  private disposed = false;
  private ro: ResizeObserver;
  private onProgress: (progress: number) => void;
  private onError: () => void;
  private onReady?: () => void;

  constructor(container: HTMLElement, onProgress: (progress: number) => void, onError: () => void, onReady: () => void) {
    this.container = container;
    this.onProgress = onProgress;
    this.onError = onError;
    this.onReady = onReady;
    const w = Math.max(container.clientWidth, 320);
    const h = Math.max(container.clientHeight, 320);

    const canvas = document.createElement('canvas');
    // CameraFinish copies the backbuffer into an RGBA texture.
    const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance', alpha: true });
    if (!context || context.isContextLost()) throw new Error('WebGL 2 unavailable');
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    this.renderer.setClearAlpha(1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // The open door and carriage move inside the silhouette of the enclosure.
    // Only the fixed shell casts a shadow in the initial four seconds.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene.background = new THREE.Color('#EEEDE8');

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const environment = new RoomEnvironment();
    this.envRT = this.pmrem.fromScene(environment, 0, .1, 100, { size: 64 });
    environment.dispose();
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = .42;

    this.camera = new THREE.PerspectiveCamera(FOV, w / h, .5, 200);
    this.showroom = new Showroom();
    this.scene.add(this.showroom);
    this.layoutHero();

    this.setupLights();

    canvas.addEventListener('webglcontextlost', this.onError);
    container.appendChild(canvas);
    this.motion.addEventListener('change', this.requestFrame);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);

    void this.loadModel();
    this.requestFrame();
  }

  private async loadModel() {
    try {
      const loader = new USDLoader();
      const [group, enamel] = await Promise.all([
        loader.loadAsync(MODEL_URL),
        new THREE.TextureLoader().loadAsync(new URL('../assets/enamel.webp', import.meta.url).href),
        this.showroom.load(),
      ]);
      if (this.disposed) {
        enamel.dispose();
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

      // The service side is fully occluded on the straight frontal dolly.
      // Leave it in the source file for other views, out of all render passes here.
      wrapper.traverse((o) => {
        if (/^(FlexibleExhaustDuct|NewGreyGreenExhaust|RightSideEquipment|CNC_open_keyboard_shelf_accessories|Kerf_\d+_\d+)$/.test(o.name)) {
          o.visible = false;
        }
        if (o instanceof THREE.Mesh) {
          o.castShadow = /_panel$|_chassis|_beam|_column|Roof_cover|_leg$|_rail$|_foot$|Guide_support/.test(o.parent?.name ?? '');
          o.receiveShadow = true;
        }
      });
      this.applyTimeline(0);
      this.disposeFinishes = detailMachine(wrapper, enamel);
      this.syncInstances = instanceMachine(wrapper, clip);
      this.showroom.bakeReflection(this.renderer, wrapper);
      // Camera and mixer updates are explicit. Do not visit the whole model
      // a second time inside renderer.render().
      this.scene.updateMatrixWorld(true);
      this.scene.matrixWorldAutoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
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
    this.model.updateMatrixWorld();
    this.syncInstances?.();
  }

  // ───────────────────────── Scene setup ─────────────────────────
  private setupLights() {
    this.scene.add(new THREE.HemisphereLight('#edf4ff', '#c5bdb0', .53));
    const key = new THREE.DirectionalLight('#fff5df', 2.24);
    key.position.set(10.4, 10, 5.9);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const d = 6.2;
    Object.assign(key.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: 40 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = .018;
    key.shadow.radius = 5;
    key.target.position.set(0, 0, 0);
    this.scene.add(key, key.target);

    const fill = new THREE.DirectionalLight('#d2e6ff', .39);
    fill.position.set(-10, 4, 4);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight('#ffffff', 0.8);
    rim.position.set(-4, 7, -10);
    this.scene.add(rim);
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
    const lensDistance = lerp(8.65, 6.08, portrait) / (aspect * HALF_FOV);
    this.heroDistance = FRONT_Z + Math.max(15.7, 9700 / height, lensDistance);
    // At a phone's longer shooting distance keep the bed and the top edges
    // visible. The optical axis stays level throughout the approach.
    this.eyeHeight = EYE_HEIGHT + Math.max(0, this.heroDistance - 23) * .092;
    this.heroLift = lerp(.145, .077, portrait) - .075 * (1 - smoothstep(410, 670, height));

    // Fit the entire 10 m machine in the final shot, including its exchange table.
    // The walls stay in place: the camera passes the point where both leave the frustum.
    const halfWidth = lerp(5.92, 5.47, portrait);
    const closest = FRONT_Z + Math.max(10, halfWidth / (aspect * HALF_FOV));
    this.endDistance = Math.min(closest, this.heroDistance * lerp(.76, .88, portrait));
    this.showroom.layout(this.heroDistance, aspect, HALF_FOV, this.eyeHeight);
    this.showroom.updateMatrixWorld(true);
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
    // The document already carries the wheel inertia. Keep the shot on the same
    // clock as the page so it cannot lag behind when sticky positioning ends.
    const moving = !reduced && this.current !== this.target;
    this.current = reduced ? 0 : this.target;
    this.onProgress(this.current);
    const approach = lerp(this.current, smoothstep(0, 1, this.current), .65);

    if (this.model) {
      // A single level dolly. The default camera points down -Z for the entire shot.
      const distance = lerp(this.heroDistance, this.endDistance, approach);
      const frameHeight = 2 * (distance - FRONT_Z) * HALF_FOV;
      const lift = this.heroLift * (1 - approach) - (this.eyeHeight - 1.27) / frameHeight;
      this.camera.position.set(0, this.eyeHeight, distance);
      const { width, height } = this.renderer.domElement;
      this.camera.setViewOffset(width, height, 0, -lift * height, width, height);

      // Stop at the end of the opening movement. No cut or pallet swap follows.
      this.applyTimeline(approach * OPENING_SECONDS);
      this.renderer.render(this.scene, this.camera);
      this.finish.render(this.renderer, distance - FRONT_Z, .5 - lift, dt, moving);
      if (this.onReady && !this.renderer.getContext().isContextLost()) {
        this.container.classList.add('scene-ready');
        this.onReady();
        this.onReady = undefined;
      }
    }
    if (moving) this.requestFrame();
  };

  public dispose() {
    this.disposed = true;
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onError);
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.motion.removeEventListener('change', this.requestFrame);
    this.ro.disconnect();
    this.mixer?.stopAllAction();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.showroom.dispose();
    this.finish.dispose();
    this.disposeFinishes?.();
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
