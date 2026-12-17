import * as THREE from 'three';
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { LaserPartId } from '../data/laserData';

export interface LaserTelemetry {
  x: number;
  y: number;
  z: number;
  power: number;
  speed: number;
  cutProgress: number;
  exchangeProgress: number;
  progress: number;
  activeChapter: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const MODEL_URL = '/store/oree-ph3015.usdz';

/**
 * Scroll -> USD timeline (seconds). The authoring timeline runs a full work cycle:
 * door opens -> cut #1 -> pallet exchange -> cut #2 -> exchange back -> door closes.
 * The warp gives every story chapter its own phase instead of replaying cut/exchange twice.
 * Timeline beats (24 fps): cut1 97-698f, exchange1 698-842f, cut2 ~872-1440f, exchange2 1440-1612f.
 */
const TIME_WARP: Array<[number, number]> = [
  [0.0, 0.0],
  [0.17, 4.08],   // 98f — door open, cut about to start (hero)
  [0.4, 29.08],   // 698f — cut #1 done (construction)
  [0.52, 35.08],  // 842f — exchange #1 done (shift table)
  [0.86, 60.0],   // 1440f — cut #2 done (cutting)
  [0.97, 67.13],  // 1612f — exchange #2 done
  [1.0, 69.17],   // 1660f — door closed
];

function timelineSeconds(p: number): number {
  const x = clamp(p, 0, 1);
  for (let i = 1; i < TIME_WARP.length; i++) {
    const [p1, t1] = TIME_WARP[i];
    if (x <= p1) {
      const [p0, t0] = TIME_WARP[i - 1];
      const f = p1 === p0 ? 0 : (x - p0) / (p1 - p0);
      return lerp(t0, t1, f);
    }
  }
  return TIME_WARP[TIME_WARP.length - 1][1];
}

const CUT1_START = 109 / 24;
const CUT1_END = 698 / 24;
const CUT2_START = 879 / 24;
const CUT2_END = 1440 / 24;
const EX1_START = 698 / 24;
const EX1_END = 842 / 24;
const EX2_START = 1440 / 24;
const EX2_END = 1612 / 24;

function cutProgressAt(t: number): number {
  if (t < CUT1_END) return clamp((t - CUT1_START) / (CUT1_END - CUT1_START), 0, 1);
  if (t < CUT2_START) return 1;
  return clamp((t - CUT2_START) / (CUT2_END - CUT2_START), 0, 1);
}

function exchangeProgressAt(t: number): number {
  if (t < EX1_START) return 0;
  if (t < EX1_END) return (t - EX1_START) / (EX1_END - EX1_START);
  if (t < EX2_START) return 1;
  if (t < EX2_END) return (t - EX2_START) / (EX2_END - EX2_START);
  return 1;
}

function isCuttingAt(t: number): boolean {
  return (t >= CUT1_START && t < CUT1_END) || (t >= CUT2_START && t < CUT2_END);
}

function activeChapterAt(p: number): number {
  if (p >= 0.86) return 4;
  if (p >= 0.52) return 3;
  if (p >= 0.4) return 2;
  if (p >= 0.17) return 1;
  return 0;
}

interface CameraWaypoint {
  at: number;
  pos: THREE.Vector3;
  tgt: THREE.Vector3;
  shift: number;
}

// Model is rotated +90°: operator door at +X (right), pallet shuttle extends to -X (left),
// viewing-glass side faces the camera (+Z), auxiliary cabinets sit behind the enclosure (-Z).
const CAMERA_KEYS: CameraWaypoint[] = [
  { at: 0.0, pos: new THREE.Vector3(-9.2, 3.8, 8.6), tgt: new THREE.Vector3(-0.1, 1.2, 0), shift: 0.17 },
  { at: 0.1, pos: new THREE.Vector3(-9.2, 3.8, 8.6), tgt: new THREE.Vector3(-0.1, 1.2, 0), shift: 0.17 },
  { at: 0.24, pos: new THREE.Vector3(5.6, 7.2, 10.8), tgt: new THREE.Vector3(0.6, 1.3, 0), shift: -0.15 },
  { at: 0.38, pos: new THREE.Vector3(5.6, 7.2, 10.8), tgt: new THREE.Vector3(0.6, 1.3, 0), shift: -0.14 },
  { at: 0.5, pos: new THREE.Vector3(-13.0, 8.0, 13.0), tgt: new THREE.Vector3(-3.2, 0.8, 0), shift: -0.3 },
  { at: 0.56, pos: new THREE.Vector3(-13.0, 8.0, 13.0), tgt: new THREE.Vector3(-3.2, 0.8, 0), shift: -0.3 },
  { at: 0.68, pos: new THREE.Vector3(5.2, 4.1, 8.4), tgt: new THREE.Vector3(1.0, 1.05, 0), shift: 0.12 },
  { at: 0.84, pos: new THREE.Vector3(5.2, 4.1, 8.4), tgt: new THREE.Vector3(1.0, 1.05, 0), shift: 0.12 },
  { at: 0.94, pos: new THREE.Vector3(11.6, 2.8, 5.8), tgt: new THREE.Vector3(0.1, 1.3, 0), shift: 0.15 },
  { at: 1.0, pos: new THREE.Vector3(11.6, 2.8, 5.8), tgt: new THREE.Vector3(0.1, 1.3, 0), shift: 0.15 },
];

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
function fixDuplicateTrackNames(root: THREE.Object3D, clip: THREE.AnimationClip) {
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
  private controls: OrbitControls;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;
  private shadowTex = makeShadowTexture();
  private reducedMotion: boolean;

  private model: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private clipDuration = 0;
  private headNode: THREE.Object3D | null = null;
  private gantryNode: THREE.Object3D | null = null;
  private carriageNode: THREE.Object3D | null = null;
  private headWorld = new THREE.Vector3();
  private hasHeadWorld = false;

  private partMats: Record<Exclude<LaserPartId, null>, THREE.MeshPhysicalMaterial[]> = {
    enclosure: [], gantry: [], head: [], bed: [], table: [],
  };
  private origEmissive = new Map<THREE.MeshPhysicalMaterial, { color: number; intensity: number }>();
  private hovered: LaserPartId = null;

  private target = 0;
  private current = 0;
  private pointer = new THREE.Vector2();
  private smoothPointer = new THREE.Vector2();
  private freeOrbit = false;
  private camPos = new THREE.Vector3();
  private camTgt = new THREE.Vector3();
  private camShift = 0;
  private camInit = false;
  private last = performance.now();
  private raf: number | null = null;
  private disposed = false;
  private ro: ResizeObserver;
  private onTelemetry?: (t: LaserTelemetry) => void;
  private onReady?: () => void;
  private onError?: (e: unknown) => void;
  private lastEmit = 0;
  private loadingEl: HTMLDivElement | null = null;

  constructor(
    container: HTMLElement,
    onTelemetry?: (t: LaserTelemetry) => void,
    onReady?: () => void,
    onError?: (e: unknown) => void
  ) {
    this.container = container;
    this.onTelemetry = onTelemetry;
    this.onReady = onReady;
    this.onError = onError;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    this.scene.fog = new THREE.Fog('#EEEDE8', 30, 75);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.35;

    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enabled = false;
    this.controls.enableDamping = true;
    this.controls.enableZoom = false;
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.setupLights();
    this.setupFloor();
    this.showLoading('Загружаем 3D-модель станка…');

    window.addEventListener('pointermove', this.onPointer, { passive: true });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);

    void this.loadModel();
    this.update(0, 0.016, true);
    this.loop();
  }

  private showLoading(text: string) {
    if (!this.loadingEl) {
      const el = document.createElement('div');
      el.className = 'scene-loading';
      el.setAttribute('role', 'status');
      this.loadingEl = el;
      this.container.appendChild(el);
    }
    this.loadingEl.textContent = text;
    this.loadingEl.style.display = '';
  }

  private hideLoading() {
    if (this.loadingEl) this.loadingEl.style.display = 'none';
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
      // Rotate so the door end sits left and the exchange extension right, then centre.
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
        fixDuplicateTrackNames(group, clip);
        this.clipDuration = clip.duration;
        this.mixer = new THREE.AnimationMixer(group);
        const action = this.mixer.clipAction(clip);
        action.enabled = true;
        action.weight = 1;
        action.play();
      }

      this.resolverNodes(group);
      this.registerPartMaterials(group);
      wrapper.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      wrapper.updateMatrixWorld(true);
      this.applyTimeline(0, true);
      this.hideLoading();
      this.onReady?.();
    } catch (error) {
      if (this.disposed) return;
      console.error(error);
      this.showLoading('Не удалось загрузить 3D-модель станка.');
      this.onError?.(error);
    }
  }

  private findByName(root: THREE.Object3D, name: string): THREE.Object3D | null {
    let found: THREE.Object3D | null = null;
    root.traverse((o) => {
      if (!found && o.name === name) found = o;
    });
    return found;
  }

  private resolverNodes(root: THREE.Object3D) {
    this.headNode = this.findByName(root, 'N181_LASER_HEAD_Z_axis');
    this.gantryNode = this.findByName(root, 'N136_GANTRY_Y_axis');
    this.carriageNode = this.findByName(root, 'N176_CARRIAGE_X_axis');
    if (this.headNode) {
      this.headNode.getWorldPosition(this.headWorld);
      this.hasHeadWorld = true;
    }
  }

  private registerPartMaterials(root: THREE.Object3D) {
    const addMeshes = (part: Exclude<LaserPartId, null>, node: THREE.Object3D | null, skip?: (o: THREE.Object3D) => boolean) => {
      if (!node) return;
      const seen = new Set<THREE.MeshPhysicalMaterial>(this.partMats[part]);
      node.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || (skip && skip(o))) return;
        const mat = o.material as THREE.MeshPhysicalMaterial;
        if (!mat || !('emissive' in mat) || seen.has(mat)) return;
        seen.add(mat);
        this.partMats[part].push(mat);
        if (!this.origEmissive.has(mat)) {
          this.origEmissive.set(mat, { color: mat.emissive.getHex(), intensity: mat.emissiveIntensity });
        }
      });
    };

    const n0 = this.findByName(root, 'N0_OREE_LASER_exterior_reconstruction');
    if (n0) {
      const enclosureRe = /side|enclosure|panel|door|hatch|column|header|trim|pedestal/i;
      for (const child of n0.children) {
        if (enclosureRe.test(child.name)) addMeshes('enclosure', child);
        else if (/chassis|Exchange_bed|Inside_table_rail/i.test(child.name)) addMeshes('bed', child);
      }
    }
    addMeshes('bed', this.findByName(root, 'N48b_Inner_bottom_black_plate'));

    const gantry = this.gantryNode;
    const carriage = this.carriageNode;
    if (gantry) {
      const gantrySeen = new Set<THREE.MeshPhysicalMaterial>();
      gantry.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        // carriage subtree belongs to 'head' callout, not the gantry beam
        let inCarriage = false;
        let p: THREE.Object3D | null = o;
        while (p) { if (p === carriage) { inCarriage = true; break; } p = p.parent; }
        if (inCarriage) return;
        const mat = o.material as THREE.MeshPhysicalMaterial;
        if (mat && 'emissive' in mat && !gantrySeen.has(mat)) {
          gantrySeen.add(mat);
          this.partMats.gantry.push(mat);
          if (!this.origEmissive.has(mat)) this.origEmissive.set(mat, { color: mat.emissive.getHex(), intensity: mat.emissiveIntensity });
        }
      });
    }

    addMeshes('head', this.headNode, (o) => /Spark_|Cutting_glow/i.test(o.name));
    const skipKerf = (o: THREE.Object3D) => {
      let p: THREE.Object3D | null = o;
      while (p) { if (/^Kerf_/.test(p.name)) return true; p = p.parent; }
      return false;
    };
    addMeshes('table', this.findByName(root, 'Pallet_A'), skipKerf);
    addMeshes('table', this.findByName(root, 'Pallet_B'), skipKerf);
  }

  private applyTimeline(timelineTime: number, _snap = false) {
    if (!this.mixer || this.clipDuration <= 0) return;
    const t = clamp(timelineTime, 0, this.clipDuration);
    this.mixer.setTime(t);
    this.model?.updateMatrixWorld(true);
    if (this.headNode) {
      this.headNode.getWorldPosition(this.headWorld);
      this.hasHeadWorld = true;
    }
  }

  // ───────────────────────── Scene setup ─────────────────────────
  private setupLights() {
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#c9c7bf', 0.55));
    const key = new THREE.DirectionalLight('#fffaf2', 1.6);
    key.position.set(-6, 12, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const d = 9;
    Object.assign(key.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: 40 });
    key.shadow.bias = -0.0004;
    key.shadow.radius = 3;
    key.target.position.set(0, 0, 0);
    this.scene.add(key, key.target);

    const fill = new THREE.DirectionalLight('#e4e8ee', 0.45);
    fill.position.set(10, 5, 6);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight('#ffffff', 0.8);
    rim.position.set(4, 7, -10);
    this.scene.add(rim);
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
      new THREE.PlaneGeometry(13, 5.4),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.85 })
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0.4, 0.003, 0.3);
    this.scene.add(contact);
  }

  // ───────────────────────── Public API ─────────────────────────
  public setScrollProgress(p: number) { this.target = clamp(p, 0, 1); }
  public setHoveredPart(p: LaserPartId) { this.hovered = p; }
  public setFreeOrbit(on: boolean) {
    this.freeOrbit = on;
    this.controls.enabled = on;
    this.camera.clearViewOffset();
    if (on) {
      this.controls.target.copy(this.camTgt);
      this.controls.update();
    }
  }
  public nudgeZoom(delta: number) {
    if (!this.freeOrbit) return;
    const dir = this.camera.position.clone().sub(this.controls.target);
    dir.setLength(clamp(dir.length() + delta, 4, 26));
    this.camera.position.copy(this.controls.target).add(dir);
    this.controls.update();
  }
  public resetOrbitView() {
    this.camera.position.copy(this.camPos);
    this.controls.target.copy(this.camTgt);
    this.controls.update();
  }

  private onPointer = (e: PointerEvent) => {
    this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  };

  private resize() {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 320);
    const h = Math.max(this.container.clientHeight, 320);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // ───────────────────────── Animation ─────────────────────────
  private update(p: number, dt: number, immediate = false) {
    const now = performance.now() * 0.001;
    const aspect = this.camera.aspect;
    const narrow = aspect < 1.05;
    const dist = narrow ? clamp(1.45 / aspect, 1.6, 3.2) : aspect < 1.4 ? 1.15 : 1;

    const timeline = timelineSeconds(p);
    this.applyTimeline(timeline);

    // ── Hover highlight ──
    if (this.model) {
      (Object.keys(this.partMats) as Array<Exclude<LaserPartId, null>>).forEach((k) => {
        const on = this.hovered === k;
        for (const m of this.partMats[k]) {
          const orig = this.origEmissive.get(m);
          if (!orig) continue;
          if (on) m.emissive.set('#E2513A');
          else m.emissive.setHex(orig.color);
          const targetIntensity = on ? 0.45 : orig.intensity;
          m.emissiveIntensity = lerp(m.emissiveIntensity, targetIntensity, Math.min(1, dt * 8));
        }
      });
    }

    // ── Camera choreography ──
    let k0 = CAMERA_KEYS[0];
    let k1 = CAMERA_KEYS[CAMERA_KEYS.length - 1];
    let tLocal = 0;
    for (let i = 1; i < CAMERA_KEYS.length; i++) {
      if (p <= CAMERA_KEYS[i].at) {
        k0 = CAMERA_KEYS[i - 1];
        k1 = CAMERA_KEYS[i];
        tLocal = smoothstep(k0.at, k1.at, p);
        break;
      }
    }
    const pos = new THREE.Vector3().lerpVectors(k0.pos, k1.pos, tLocal);
    const tgt = new THREE.Vector3().lerpVectors(k0.tgt, k1.tgt, tLocal);
    pos.sub(tgt).multiplyScalar(dist).add(tgt);

    // During the cutting chapter, ease the target toward the laser head.
    if (this.hasHeadWorld) {
      const cutWindow = smoothstep(0.54, 0.62, p) * (1 - smoothstep(0.82, 0.88, p));
      if (cutWindow > 0) tgt.lerp(this.headWorld, 0.45 * cutWindow);
    }

    if (!this.reducedMotion) {
      this.smoothPointer.lerp(this.pointer, Math.min(1, dt * 3));
      pos.x += this.smoothPointer.x * 0.45;
      pos.y -= this.smoothPointer.y * 0.3;
    } else {
      this.smoothPointer.set(0, 0);
    }
    // Portrait: aim below the machine so it sits in the upper frame, above the text block.
    if (narrow) tgt.y -= 0.9;
    const shift = narrow ? 0 : lerp(k0.shift, k1.shift, tLocal);

    if (immediate || !this.camInit || this.reducedMotion) {
      this.camPos.copy(pos);
      this.camTgt.copy(tgt);
      this.camShift = shift;
      this.camInit = true;
    } else {
      const d = 1 - Math.exp(-dt * 5.5);
      this.camPos.lerp(pos, d);
      this.camTgt.lerp(tgt, d);
      this.camShift = lerp(this.camShift, shift, d);
    }

    if (!this.freeOrbit) {
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTgt);
      const w = this.renderer.domElement.width;
      const h = this.renderer.domElement.height;
      this.camera.setViewOffset(w, h, -this.camShift * w, 0, w, h);
    } else {
      this.controls.update();
    }

    // ── Telemetry ──
    const perf = performance.now();
    if (this.onTelemetry && (immediate || perf - this.lastEmit > 40)) {
      this.lastEmit = perf;
      const cutting = isCuttingAt(timeline);
      const gx = this.gantryNode ? this.gantryNode.position.z : 0;
      const cx = this.carriageNode ? this.carriageNode.position.x : 0;
      const hz = this.headNode ? this.headNode.position.y : 0;
      this.onTelemetry({
        x: (cx + 1.25) * 1000,
        y: (gx + 2.6) * 1000,
        z: Math.max(0, (hz + 0.55) * 1000),
        power: cutting ? 6 : 0,
        speed: cutting ? 24 + Math.sin(now * 1.7) * 3 : 0,
        cutProgress: cutProgressAt(timeline),
        exchangeProgress: exchangeProgressAt(timeline),
        progress: p,
        activeChapter: activeChapterAt(p),
      });
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    this.current = this.reducedMotion
      ? this.target
      : lerp(this.current, this.target, 1 - Math.exp(-dt * 7.5));
    this.update(this.current, dt);
    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    this.disposed = true;
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    window.removeEventListener('pointermove', this.onPointer);
    this.ro.disconnect();
    this.controls.dispose();
    this.mixer?.stopAllAction();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.shadowTex.dispose();
    this.scene.traverse((o) => {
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
    if (this.loadingEl) this.loadingEl.remove();
    if (this.renderer.domElement.parentNode === this.container) this.container.removeChild(this.renderer.domElement);
  }
}
