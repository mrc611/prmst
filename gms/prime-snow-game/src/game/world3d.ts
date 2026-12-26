import * as THREE from "three";
import { Sfx } from "./audio";
import {
  animateCharacterRig,
  applySuitToRig,
  createCharacterRig,
  type CharacterRig,
} from "./character3d";
import type {
  BodyMode,
  BuildKind,
  FeedItem,
  NetMsg,
  PeerInfo,
  Quality,
  ToolMode,
} from "./protocol";
import { BUILD_META, Structures3D, type DebrisSpawn, type Snowman3D } from "./structures3d";
import { PLAY_HALF, Terrain3D } from "./terrain3d";
import { createProceduralTextures, createSkyDome, type ProceduralTextures } from "./textures3d";
import { TEAM_COLORS, TEAM_NAMES, autoBase, populateArena, validPlan, type Team, type Match } from "./arena";
import { outfit, clamp, damp, hash1, rnd, safeSuit, shortId } from "./util";

const GRAVITY = 24.0;
const RUN_SPEED = 8.4;
const JUMP_V = 9.4;
const MIN_BALL_R = 0.24;
const MAX_BALL_R = 1.38;
const MAX_BALLS = 90;
const MAX_DEBRIS = 520;
const MAX_PUFFS = 240;
const HELLO_EVERY = 2.3;
const STATE_EVERY = 0.06;
const PEER_TIMEOUT = 11;

// Combat feel
const ROUND_MS = 90_000;
const CHARGE_TIME = 0.46;
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
const DASH_SPEED = 17.5;
const DASH_TIME = 0.2;
const DASH_CD = 1.0;
const FPS_FOV = 74;
const ORBIT_FOV = 42;
const COARSE_POINTER =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(pointer: coarse)").matches
    : false;

interface QualityPreset {
  prCap: number;
  shadow: number;
  shadowType: THREE.ShadowMapType;
  shadows: boolean;
  snow: number;
}

function qualityPreset(q: Quality): QualityPreset {
  if (q === "low") {
    return { prCap: 1, shadow: 512, shadowType: THREE.BasicShadowMap, shadows: false, snow: 700 };
  }
  if (q === "mid") {
    return { prCap: 1.5, shadow: 1536, shadowType: THREE.PCFShadowMap, shadows: true, snow: 1500 };
  }
  return { prCap: 2, shadow: 2048, shadowType: THREE.PCFSoftShadowMap, shadows: true, snow: 3000 };
}

export interface WorldStats3D {
  flakes: number;
  balls: number;
  chunks: number;
  structures: number;
  snowmen: number;
  tunnels: number;
  people: number;
  score: number;
  wind: boolean;
  paused: boolean;
  quality: Quality;
  tool: ToolMode;
  buildKind: BuildKind;
  digRaise: boolean;
  xray: boolean;
  inTunnel: boolean;
  holding: boolean;
  holdRadius: number;
  fps: number;
  selfMode: BodyMode;
  selfDown: number;
  feed: FeedItem[];
  peers: PeerInfo[];
  // Combat & views
  fpsView: boolean;
  charging: boolean;
  charge: number;
  dashCd: number; // 0 = ready, 1 = just used
  ping: number;
  secondsLeft: number;
  team: Team;
  teams: [number, number];
  result: string;
  walking: boolean;
}

export interface WorldOptions3D {
  container: HTMLElement;
  sfx: Sfx;
  quality: Quality;
  onImpact: (received: boolean, head: boolean) => void;
  onStats: (s: WorldStats3D) => void;
  playerName: string;
  playerSuit: number;
}

interface Ball3D {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  state: "free" | "held";
  inTunnel: boolean;
  contact: boolean;
  age: number;
  ghost: boolean;
  alive: boolean;
  mesh: THREE.Mesh;
}

interface Debris3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  size: number;
  color: number;
  isIce: boolean;
  life: number;
  maxLife: number;
  settled: boolean;
}

interface Puff3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  grow: number;
  life: number;
  maxLife: number;
}

interface Player3D {
  id: string;
  netId: string;
  name: string;
  suit: number;
  isLocal: boolean;
  isNpc: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  ragPitch: number;
  ragRoll: number;
  vPitch: number;
  vRoll: number;
  mode: BodyMode;
  grounded: boolean;
  inTunnel: boolean;
  runPhase: number;
  stepAcc: number;
  downT: number;
  downTotal: number;
  spawnT: number;
  rig: CharacterRig;
  ai?: {
    timer: number;
    dirX: number;
    dirZ: number;
    speed: number;
    idle: number;
    react: number;
  };
  net?: {
    buf: RemoteSnap[];
    at: number;
    tmode: BodyMode;
    tinT: boolean;
  };
}

interface RemoteSnap {
  at: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
}

interface Emote3D {
  sprite: THREE.Sprite;
  owner: Player3D;
  start: number;
  until: number;
}

export const EMOTE_TEXTS = ["Привет! 👋", "Ха-ха! 😂", "Огонь! 🔥", "Класс! 👍", "Ой-ой… 😵", "В бой! ❄️"] as const;

interface Hold3D {
  ball: Ball3D;
  tx: number;
  tz: number;
  vx: number;
  vz: number;
  samples: Array<{ t: number; x: number; z: number }>;
  lastMoveAt: number;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _axis = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _norm = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPt = new THREE.Vector3();

const MOVE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Space",
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
]);

export class World3D {
  private container: HTMLElement;
  private sfx: Sfx;
  private opts: WorldOptions3D;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: ProceduralTextures;
  private skyDome: THREE.Mesh;
  private moonLight: THREE.DirectionalLight;

  terrain: Terrain3D;
  structures: Structures3D;
  private lobby?: { terrain: Terrain3D; structures: Structures3D; x: number; z: number; y: number; tunnel: boolean; balls: Ball3D[] };
  private arena?: { terrain: Terrain3D; structures: Structures3D };
  private host = false;
  private hostId = "";
  private points = new Map<string, number>();
  private result = "";
  private basePlan = "";
  private slow = false;
  private blocked = false;

  private local: Player3D;
  private npcs: Player3D[] = [];
  readonly players: Player3D[] = [];
  readonly balls: Ball3D[] = [];
  private debris: Debris3D[] = [];
  private puffs: Puff3D[] = [];

  private ballGeo: THREE.SphereGeometry;
  private ballMat: THREE.MeshStandardMaterial;
  private debrisMesh: THREE.InstancedMesh;
  private puffMesh: THREE.InstancedMesh;

  // Snowfall GPU particle system (animated fully in the vertex shader)
  private snowPoints!: THREE.Points;
  private snowMat!: THREE.ShaderMaterial;
  private snowCount = 1500;

  // Dynamic resolution & quality adaptation
  private basePR = 1;
  private dynamicScale = 1;
  private lowFpsT = 0;
  private highFpsT = 0;
  private qualityAt = 0;

  // First-person mode & combat feel
  private battle: (Match & { ends: number }) | null = null;
  private lastBattle = "";
  private get fpsView(): boolean { return this.battle !== null; }
  private previousTool: ToolMode = "ball";
  private roundScore = 0;
  private throwCooldown = 0;
  private npcShotAt = 0;
  private npcShooter = 0;
  private kick = 0;
  private tilt = 0;
  private eyeHeight = 1.56;
  private shadowAt = 0;
  private viewportHeight = 720;
  private fpsPitch = 0;
  private fpsFov = FPS_FOV;
  private pointerLocked = false;
  private fpsTouch: { id: number; x: number; y: number; moved: boolean; at: number } | null = null;
  private charge: number | null = null;
  private chargeByPointer = -1;
  private lastPointerType = "mouse";
  private dashT = 0;
  private dashCd = 0;
  private dashDirX = 0;
  private dashDirZ = -1;
  private coyote = 0;
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private viewBall!: THREE.Mesh;

  // Extra multiplayer features
  private pingMs = 0;
  private pingTimer = 0;
  private emoteTextures = new Map<number, THREE.CanvasTexture>();
  private emotes: Emote3D[] = [];

  // Aim trajectory & interaction visuals
  private trajLine: THREE.Line;
  private trajPts: Float32Array;
  private targetRing: THREE.Mesh;
  private tunnelPreviewLine: THREE.Line;
  private tunnelPreviewPts: Float32Array;
  private cursorRing: THREE.Mesh;

  // Camera rig (overhead top-down angled diorama)
  private camTarget = new THREE.Vector3(0, 0, 0);
  private camYaw = 0.42;
  private camYawTarget = 0.42;
  private camPitch = 0.88; // ~50° overhead angle
  private camDist = 25;
  private camDistTarget = 25;
  private shake = 0;

  // Tools & state
  private tool: ToolMode = "ball";
  private buildKind: BuildKind = "igloo";
  private buildRot = 0;
  private digRaise = false;
  private quality: Quality;
  private windOn = true;
  private windX = 1.8;
  private windZ = 0.9;
  private paused = false;
  private destroyed = false;
  private time = 0;
  private last = 0;
  private raf = 0;
  private fpsSmooth = 60;
  private ballSeq = 0;

  // Input state
  private keys = new Set<string>();
  private jumpBuf = 0;
  private hold: Hold3D | null = null;
  private tunnelDrag: Array<[number, number]> | null = null;
  private digDrag = false;
  private digSoundAt = 0;
  private digNetAt = 0;
  private orbitDrag: { id: number; x: number; y: number } | null = null;
  private pointer = {
    sx: 0,
    sy: 0,
    wx: 0,
    wy: 0,
    wz: 0,
    inside: false,
    down: false,
    id: -1,
  };

  // Scoring, feed & networking
  private feed: FeedItem[] = [];
  private feedSeq = 0;
  private statsT = 0;
  localScore = 0;
  private netScores = new Map<string, number>();

  private netId = "";
  private onNetSend: ((m: NetMsg) => void) | null = null;
  private born = Date.now();
  private helloAt = 0;
  private stateAt = 0;

  private obs: ResizeObserver | null = null;

  constructor(opts: WorldOptions3D) {
    this.opts = opts;
    this.container = opts.container;
    this.sfx = opts.sfx;
    this.quality = opts.quality;

    // 1. Renderer (quality-aware AA, pixel ratio & shadow cost)
    const preset = qualityPreset(this.quality);
    const useAA = this.quality === "high" && !COARSE_POINTER && window.devicePixelRatio < 1.5;
    this.renderer = new THREE.WebGLRenderer({
      antialias: useAA,
      powerPreference: "high-performance",
      alpha: false,
      stencil: false,
    });
    this.basePR = Math.min(window.devicePixelRatio || 1, preset.prCap);
    this.dynamicScale = 1;
    this.renderer.setPixelRatio(this.basePR);
    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = preset.shadowType;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.touchAction = "none";
    this.container.appendChild(this.renderer.domElement);

    // 2. Scene & atmospheric twilight fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07101f);
    this.scene.fog = new THREE.FogExp2(0x0b172a, 0.0112);

    // 3. Overhead 3D camera
    const w = this.container.clientWidth || window.innerWidth || 1;
    const h = this.container.clientHeight || window.innerHeight || 1;
    if (w / h < 0.7) this.camDist = this.camDistTarget = 37;
    this.camera = new THREE.PerspectiveCamera(ORBIT_FOV, w / h, 0.18, 280);
    this.scene.add(this.camera);

    // 4. Textures & sky
    this.textures = createProceduralTextures();
    this.skyDome = createSkyDome();
    this.scene.add(this.skyDome);

    // 5. Cinematic Moonlit Lighting
    const hemi = new THREE.HemisphereLight(0x8bb6ea, 0x1e3450, 1.05);
    this.scene.add(hemi);

    this.moonLight = new THREE.DirectionalLight(0xd7eaff, 2.25);
    this.moonLight.position.set(28, 42, -22);
    this.moonLight.castShadow = preset.shadows;
    this.moonLight.shadow.mapSize.set(preset.shadow, preset.shadow);
    this.moonLight.shadow.camera.near = 6;
    this.moonLight.shadow.camera.far = 120;
    const frustum = 32;
    this.moonLight.shadow.camera.left = -frustum;
    this.moonLight.shadow.camera.right = frustum;
    this.moonLight.shadow.camera.top = frustum;
    this.moonLight.shadow.camera.bottom = -frustum;
    this.moonLight.shadow.bias = -0.0005;
    this.moonLight.shadow.normalBias = 0.04;
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    // Warm sunset/horizon rim fill
    const rimLight = new THREE.DirectionalLight(0xffcda0, 0.42);
    rimLight.position.set(-34, 14, 26);
    this.scene.add(rimLight);

    // Glowing moon sprite in sky
    const moonMat = new THREE.SpriteMaterial({
      map: this.textures.glowSprite,
      color: 0xdceeff,
      transparent: true,
      opacity: 0.9,
      fog: false,
      depthWrite: false,
    });
    const moonSprite = new THREE.Sprite(moonMat);
    moonSprite.position.set(65, 58, -75);
    moonSprite.scale.set(22, 22, 1);
    this.scene.add(moonSprite);

    // 6. Terrain + Tunnels + Structures
    this.terrain = new Terrain3D(this.textures);
    this.scene.add(this.terrain.group);

    this.structures = new Structures3D(this.textures);
    this.scene.add(this.structures.group);

    // 7. Ambient alpine forest & mountain perimeter (3 instanced draw calls!)
    this.buildAlpineEnvironment();

    // 8. Shared geometries & instanced particle/debris pools
    this.ballGeo = new THREE.SphereGeometry(1, 20, 16);
    this.ballMat = new THREE.MeshStandardMaterial({
      color: 0xf2f8ff,
      roughness: 0.72,
      metalness: 0.03,
      bumpMap: this.textures.snowBump,
      bumpScale: 0.08,
      roughnessMap: this.textures.snowRoughness,
    });

    this.viewBall = new THREE.Mesh(this.ballGeo, this.ballMat);
    this.viewBall.visible = false;
    this.viewBall.frustumCulled = false;
    this.camera.add(this.viewBall);

    const debGeo = new THREE.DodecahedronGeometry(0.55, 0);
    const debMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.04,
    });
    this.debrisMesh = new THREE.InstancedMesh(debGeo, debMat, MAX_DEBRIS);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.receiveShadow = true;
    this.debrisMesh.setColorAt(0, _color.setHex(0xeef7ff));
    this.debrisMesh.count = 0;
    this.debrisMesh.frustumCulled = false;
    this.scene.add(this.debrisMesh);

    const puffGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const puffMat = new THREE.MeshBasicMaterial({
      color: 0xe6f3ff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, MAX_PUFFS);
    this.puffMesh.count = 0;
    this.puffMesh.frustumCulled = false;
    this.scene.add(this.puffMesh);

    // 9. GPU Snowfall
    this.initSnowfall();

    // 10. Interactive trajectory arc, landing ring, cursor reticle & tunnel preview
    this.trajPts = new Float32Array(32 * 3);
    const trajGeo = new THREE.BufferGeometry();
    trajGeo.setAttribute("position", new THREE.BufferAttribute(this.trajPts, 3));
    const trajMat = new THREE.LineDashedMaterial({
      color: 0xd8f0ff,
      dashSize: 0.55,
      gapSize: 0.35,
      transparent: true,
      opacity: 0.85,
    });
    this.trajLine = new THREE.Line(trajGeo, trajMat);
    this.trajLine.visible = false;
    this.trajLine.frustumCulled = false;
    this.scene.add(this.trajLine);

    const ringGeo = new THREE.RingGeometry(0.45, 0.72, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.targetRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xa6e1ff,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);

    const curGeo = new THREE.RingGeometry(0.32, 0.42, 24);
    curGeo.rotateX(-Math.PI / 2);
    this.cursorRing = new THREE.Mesh(
      curGeo,
      new THREE.MeshBasicMaterial({
        color: 0xdaf0ff,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.cursorRing.visible = false;
    this.scene.add(this.cursorRing);

    this.tunnelPreviewPts = new Float32Array(64 * 3);
    const tpGeo = new THREE.BufferGeometry();
    tpGeo.setAttribute("position", new THREE.BufferAttribute(this.tunnelPreviewPts, 3));
    this.tunnelPreviewLine = new THREE.Line(
      tpGeo,
      new THREE.LineBasicMaterial({ color: 0x76d6ff, transparent: true, opacity: 0.9 })
    );
    this.tunnelPreviewLine.visible = false;
    this.tunnelPreviewLine.frustumCulled = false;
    this.scene.add(this.tunnelPreviewLine);

    // 11. Players (local + 2 playful 3D NPCs)
    this.local = this.createPlayer("me", opts.playerName, opts.playerSuit, -1, 4, true, false, "local");
    this.players.push(this.local);

    const npc1 = this.createPlayer("npc-1", "Тимка", 2, 6, -3, false, true, "npc");
    npc1.ai = { timer: 1.4, dirX: -0.6, dirZ: 0.8, speed: 3.4, idle: 0, react: 0 };
    const npc2 = this.createPlayer("npc-2", "Луна", 1, -8, -5, false, true, "npc");
    npc2.ai = { timer: 2.2, dirX: 0.7, dirZ: 0.5, speed: 3.2, idle: 0.5, react: 0 };
    this.npcs.push(npc1, npc2);
    this.players.push(npc1, npc2);

    // 12. Seed an inviting starter alpine scene (a warm outpost + starter tunnel!)
    this.seedStarterScene();

    this.camTarget.set(this.local.x, this.local.y + 0.9, this.local.z);
    this.resize();
    this.updateCamera(1);

    this.addFeed(
      "Добро пожаловать в 3D-снег! Катай снежки, строй крепости, рой тоннели (клавиши 1–5).",
      "info"
    );

    // Events
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", this.onPointerDown);
    dom.addEventListener("pointermove", this.onPointerMove);
    dom.addEventListener("pointerup", this.onPointerUp);
    dom.addEventListener("pointercancel", this.onPointerUp);
    dom.addEventListener("pointerleave", this.onPointerLeave);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
    dom.addEventListener("contextmenu", this.onContextMenu);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    if (typeof ResizeObserver !== "undefined") {
      this.obs = new ResizeObserver(() => this.resize());
      this.obs.observe(this.container);
    }

    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private seedStarterScene(): void {
    // Cozy starter outpost near the center so the 3D scene immediately looks alive
    this.structures.build("igloo", -7.5, -6.5, 0.55, this.terrain, "world", "init-igloo");
    this.structures.build("wall", 5.8, -5.5, -0.35, this.terrain, "world", "init-wall");
    this.structures.build("lantern", 2.6, -2.8, 0, this.terrain, "world", "init-lamp");
    this.structures.build("snowman", 4.6, 1.2, -0.6, this.terrain, "world", "init-sm");
    // Starter 3D underground tunnel with glowing icy entrance portals!
    this.terrain.createTunnel(
      [
        [-3.5, 9.2],
        [1.2, 8.6],
        [6.4, 7.6],
      ],
      1.65,
      "init-tun"
    );
    this.terrain.flush();
    this.structures.update(0.016, 0);
  }

  private buildAlpineEnvironment(): void {
    // Snow-laden pine trees ringing the clearing
    const treePositions: Array<{ x: number; z: number; s: number; rot: number }> = [];
    for (let i = 0; i < 120; i++) {
      const ang = (i / 120) * Math.PI * 2 + hash1(i, 7) * 0.14;
      const dist = (PLAY_HALF + 3.2 + hash1(i, 19) * 13) / Math.max(Math.abs(Math.sin(ang)), Math.abs(Math.cos(ang)));
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      treePositions.push({ x, z, s: 0.8 + hash1(i, 31) * 0.9, rot: hash1(i, 43) * 6.28 });
    }

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 1.8, 6);
    trunkGeo.translate(0, 0.9, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.95 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);

    // Dark pine foliage cones
    const pineGeo = new THREE.ConeGeometry(1.75, 4.8, 7);
    pineGeo.translate(0, 3.6, 0);
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x16312d, roughness: 0.88 });
    const pines = new THREE.InstancedMesh(pineGeo, pineMat, treePositions.length);
    pines.castShadow = true;
    pines.receiveShadow = true;

    // Snow cap on every pine crown
    const capGeo = new THREE.ConeGeometry(1.36, 2.2, 7);
    capGeo.translate(0, 5.05, 0);
    const capMat = new THREE.MeshStandardMaterial({ color: 0xdceafc, roughness: 0.78 });
    const caps = new THREE.InstancedMesh(capGeo, capMat, treePositions.length);

    treePositions.forEach((tp, i) => {
      const y = this.terrain.heightAt(
        clamp(tp.x, -PLAY_HALF - 4, PLAY_HALF + 4),
        clamp(tp.z, -PLAY_HALF - 4, PLAY_HALF + 4)
      );
      _dummy.position.set(tp.x, y - 0.15, tp.z);
      _dummy.rotation.set(0, tp.rot, 0);
      _dummy.scale.set(tp.s, tp.s, tp.s);
      _dummy.updateMatrix();
      trunks.setMatrixAt(i, _dummy.matrix);
      pines.setMatrixAt(i, _dummy.matrix);
      caps.setMatrixAt(i, _dummy.matrix);
    });
    this.scene.add(trunks, pines, caps);

    // Distant jagged alpine mountain ring on the horizon
    const peaks = 28;
    const peakGeo = new THREE.ConeGeometry(18, 34, 5);
    const peakMat = new THREE.MeshStandardMaterial({
      color: 0x243b57,
      roughness: 0.9,
      metalness: 0.05,
    });
    const peakMesh = new THREE.InstancedMesh(peakGeo, peakMat, peaks);
    for (let i = 0; i < peaks; i++) {
      const ang = (i / peaks) * Math.PI * 2;
      const dist = 88 + hash1(i, 71) * 26;
      const h = 0.75 + hash1(i, 89) * 1.1;
      const w = 0.8 + hash1(i, 97) * 0.85;
      _dummy.position.set(Math.cos(ang) * dist, 7 * h, Math.sin(ang) * dist);
      _dummy.rotation.set(0, hash1(i, 101) * 6.28, 0);
      _dummy.scale.set(w, h, w);
      _dummy.updateMatrix();
      peakMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.scene.add(peakMesh);
  }

  private initSnowfall(): void {
    if (this.snowPoints) {
      this.scene.remove(this.snowPoints);
      this.snowPoints.geometry.dispose();
      (this.snowPoints.material as THREE.Material).dispose();
    }
    this.snowCount = qualityPreset(this.quality).snow;
    const half = 38;
    const pos = new Float32Array(this.snowCount * 3);
    const rand = new Float32Array(this.snowCount * 4);
    for (let i = 0; i < this.snowCount; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      pos[i3] = rnd(0, half * 2);
      pos[i3 + 1] = rnd(0, 26);
      pos[i3 + 2] = rnd(0, half * 2);
      rand[i4] = rnd(0, 6.28); // phase
      rand[i4 + 1] = rnd(2.2, 5.4); // fall speed
      rand[i4 + 2] = rnd(0.35, 1.35); // sway amplitude
      rand[i4 + 3] = rnd(0.75, 1.55); // flake size
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aRand", new THREE.BufferAttribute(rand, 4));
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHalf: { value: half },
        uWind: { value: new THREE.Vector2(1.6, 0.8) },
        uCenter: { value: new THREE.Vector2(0, 0) },
        uPR: { value: this.renderer.getPixelRatio() },
        uMap: { value: this.textures.flakeSprite },
        uColor: { value: new THREE.Color(0xe6f3ff) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uHalf;
        uniform float uPR;
        uniform vec2 uWind;
        uniform vec2 uCenter;
        attribute vec4 aRand;
        varying float vFade;
        void main() {
          float range = uHalf * 2.0;
          float y = mod(position.y - uTime * aRand.y, 26.0);
          float x = mod(position.x + uWind.x * uTime + sin(uTime * 1.35 + aRand.x) * aRand.z, range);
          float z = mod(position.z + uWind.y * uTime + cos(uTime * 1.05 + aRand.x * 1.3) * aRand.z, range);
          vec3 wp = vec3(uCenter.x + x - uHalf, y, uCenter.y + z - uHalf);
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = -mv.z;
          float size = aRand.w * uPR * 300.0 / max(2.0, dist);
          gl_PointSize = clamp(size, 1.0 * uPR, 24.0 * uPR);
          vFade = smoothstep(0.6, 3.0, dist) * smoothstep(26.0, 17.0, y);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        varying float vFade;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a * vFade;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * tex.rgb, a * 0.92);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.snowMat = mat;
    this.snowPoints = new THREE.Points(geo, mat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.renderOrder = 2;
    this.snowPoints.geometry.setDrawRange(0, this.fpsView ? Math.floor(this.snowCount * 0.42) : this.snowCount);
    this.scene.add(this.snowPoints);
    this.stepSnowfall();
  }

  private createPlayer(
    id: string,
    name: string,
    suit: number,
    x: number,
    z: number,
    isLocal: boolean,
    isNpc: boolean,
    netId: string
  ): Player3D {
    const rig = createCharacterRig(suit, name);
    const y = this.terrain.heightAt(x, z);
    rig.root.position.set(x, y, z);
    this.scene.add(rig.root);
    return {
      id,
      netId,
      name,
      suit: safeSuit(suit),
      isLocal,
      isNpc,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      ragPitch: 0,
      ragRoll: 0,
      vPitch: 0,
      vRoll: 0,
      mode: "stand",
      grounded: true,
      inTunnel: false,
      runPhase: rnd(0, 6.28),
      stepAcc: 0,
      downT: 0,
      downTotal: 1,
      spawnT: 1,
      rig,
    };
  }

  /* ================================================================== */
  /* Public API                                                         */
  /* ================================================================== */

  setTool(tool: ToolMode): void {
    if (this.fpsView) return;
    if (this.tool === tool) return;
    if (this.hold) this.dropHold();
    this.tunnelDrag = null;
    this.tunnelPreviewLine.visible = false;
    this.digDrag = false;
    this.tool = tool;
    this.sfx.pop();
  }

  setBuildKind(kind: BuildKind): void {
    if (this.fpsView) return;
    this.buildKind = kind;
    this.tool = "build";
    this.sfx.pop();
  }

  rotateBuild(delta = Math.PI / 4): void {
    if (this.fpsView) return;
    this.buildRot = (this.buildRot + delta) % (Math.PI * 2);
    this.sfx.pop();
  }

  setDigRaise(raise: boolean): void {
    this.digRaise = raise;
  }

  toggleXray(): void {
    if (this.fpsView) return;
    this.terrain.xrayAll = !this.terrain.xrayAll;
    this.sfx.pop();
    this.addFeed(
      this.terrain.xrayAll ? "Разрез тоннелей включён — видно подземные ходы." : "Разрез тоннелей выключен.",
      "info"
    );
  }

  zoomCamera(delta: number): void {
    if (this.fpsView) return;
    this.camDistTarget = clamp(this.camDistTarget + delta, 11, 46);
  }

  rotateCamera(deltaYaw: number): void {
    this.camYawTarget += deltaYaw;
  }

  setProfile(name: string, suit: number): void {
    const s = safeSuit(suit);
    if (this.local.name === name && this.local.suit === s) return;
    this.local.name = name;
    this.local.suit = s;
    this.stylePlayer(this.local);
    if (this.onNetSend) this.sendHello();
  }

  setNet(netId: string, send: ((m: NetMsg) => void) | null, born: number, host = false): void {
    if (netId !== this.netId) {
      this.removeAllRemotes();
      if (this.battle) this.changeBattle(null);
      this.lastBattle = "";
    }
    this.host = host;
    this.hostId = host ? netId : "";
    this.netId = netId;
    this.points.clear();
    this.netScores.clear();
    this.onNetSend = send;
    if (born) this.born = born;
    if (send && !this.local.inTunnel && this.local.x === -1 && this.local.z === 4) {
      // Spread fresh arrivals instead of spawning cameras inside one another.
      const angle = rnd(0, 2 * Math.PI);
      this.local.x = Math.sin(angle) * 3;
      this.local.z = 3 + Math.cos(angle) * 3;
      this.local.y = this.terrain.heightAt(this.local.x, this.local.z);
    }
    this.helloAt = 0;
    this.stateAt = 0;
    if (send) this.sendHello();
  }

  pokeNet(): void {
    if (this.onNetSend) {
      this.sendHello();
      this.stateAt = 0;
    }
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) this.onBlur();
    else this.last = performance.now();
    if (p && this.pointerLocked) document.exitPointerLock();
    this.sfx.roll(0);
  }

  setWind(on: boolean): void {
    this.windOn = on;
    this.sfx.ambient(on ? 0.72 : 0.08);
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    const preset = qualityPreset(q);
    this.basePR = Math.min(window.devicePixelRatio || 1, preset.prCap);
    this.dynamicScale = 1;
    this.renderer.setPixelRatio(this.basePR);
    const typeChanged = this.renderer.shadowMap.type !== preset.shadowType;
    this.renderer.shadowMap.type = preset.shadowType;
    this.renderer.shadowMap.enabled = preset.shadows;
    this.shadowAt = 0;
    if (this.moonLight.shadow.map) {
      this.moonLight.shadow.map.dispose();
      this.moonLight.shadow.map = null;
    }
    this.moonLight.castShadow = preset.shadows;
    this.moonLight.shadow.mapSize.set(preset.shadow, preset.shadow);
    if (typeChanged) {
      // Shadow filtering is compiled into lit materials — refresh them once.
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.material) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) mat.needsUpdate = true;
      });
    }
    this.initSnowfall();
    this.resize();
  }

  setPlan(plan: string): void {
    this.basePlan = validPlan(plan) && /[^.]/.test(plan) ? plan : "";
  }

  setInputBlocked(blocked: boolean): void {
    this.blocked = blocked;
    if (blocked) {
      this.onBlur();
      if (this.pointerLocked) document.exitPointerLock();
    }
  }

  setWalking(walk: boolean): void { this.slow = walk; }
  private get walking(): boolean {
    return this.slow || this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
  }

  private get versus(): boolean { return !!this.battle && !!this.netId; }

  private team(id: string): Team {
    const index = this.battle?.roster.indexOf(id) ?? -1;
    return index < 0 || index % 2 === 0 ? 0 : 1;
  }

  private totals(): [number, number] {
    const scores: [number, number] = [0, 0];
    for (const [id, points] of this.points) scores[this.team(id)] += points;
    return scores;
  }

  private stylePlayer(p: Player3D): void {
    const color = this.versus ? TEAM_COLORS[this.team(p.isLocal ? this.netId : p.netId)] : undefined;
    applySuitToRig(p.rig, p.suit, p.name, color);
    if (p.rig.labelSprite) p.rig.labelSprite.visible = !this.versus;
    if (p.isNpc) p.rig.root.visible = !this.versus;
  }

  startBattle(layout = this.basePlan, requestedByGuest = false): void {
    if (this.battle || this.paused || (this.blocked && !requestedByGuest)) return;
    const roster = [this.netId, ...this.remotes().map(p => p.netId)];
    if (this.netId && roster.length < 2) {
      this.addFeed("Для матча нужен второй игрок. Отправь ссылку другу.", "info");
      return;
    }
    const plan = validPlan(layout) && /[^.]/.test(layout) ? layout : autoBase();
    if (this.netId && !this.host) {
      this.sendNet({ t: "start", layout: plan });
      return;
    }
    this.changeBattle({ id: shortId(12), ends: performance.now() + ROUND_MS, layout: plan, roster });
    this.sendHello();
    if (!requestedByGuest) this.requestLock();
  }

  private spawnAtBase(): void {
    const p = this.local;
    const index = Math.max(0, this.battle?.roster.indexOf(this.netId) ?? 0);
    const side = index % 2 === 0 ? 1 : -1;
    const slot = Math.floor(index / 2);
    p.x = side * (slot % 2 ? -1 : 1) * Math.ceil(slot / 2) * 2 % 36;
    p.z = this.netId ? 42 * side : 10;
    p.y = this.terrain.heightAt(p.x, p.z);
    p.inTunnel = false;
    p.mode = "stand";
    p.grounded = true;
    p.vx = p.vy = p.vz = p.ragPitch = p.ragRoll = 0;
    p.spawnT = 1;
    this.camYaw = this.camYawTarget = p.yaw = side > 0 ? Math.PI : 0;
    this.fpsPitch = 0;
  }

  private switchField(on: boolean, plan: string): void {
    const p = this.local;
    this.dropHold();
    this.dashT = this.dashCd = 0;
    this.debris.length = this.puffs.length = 0;
    for (const b of this.balls) this.scene.remove(b.mesh);
    this.structures.setGhost(false, this.buildKind, 0, 0, 0, 0);
    this.scene.remove(this.terrain.group, this.structures.group);
    if (on) {
      this.lobby = { terrain: this.terrain, structures: this.structures, x: p.x, y: p.y, z: p.z,
        tunnel: p.inTunnel, balls: this.balls.splice(0) };
      this.arena ??= { terrain: new Terrain3D(this.textures, true), structures: new Structures3D(this.textures, true) };
      this.terrain = this.arena.terrain;
      this.structures = this.arena.structures;
      populateArena(this.structures, this.terrain, plan);
      this.spawnAtBase();
      this.npcs.forEach((npc, i) => {
        npc.x = i ? -4 : 4;
        npc.z = i ? -2 : 1;
        npc.y = this.terrain.heightAt(npc.x, npc.z);
        npc.mode = "stand";
        npc.inTunnel = false;
        npc.spawnT = 1;
        npc.vx = npc.vy = npc.vz = 0;
      });
    } else if (this.lobby) {
      const back = this.lobby;
      this.terrain = back.terrain;
      this.structures = back.structures;
      this.balls.length = 0;
      for (const b of back.balls) { this.balls.push(b); this.scene.add(b.mesh); }
      p.x = back.x; p.y = back.y; p.z = back.z; p.inTunnel = back.tunnel;
      p.mode = "stand"; p.spawnT = 1;
      p.vx = p.vy = p.vz = p.ragPitch = p.ragRoll = 0;
      this.camTarget.set(p.x, p.y + 0.7, p.z);
      this.lobby = undefined;
    }
    this.scene.add(this.terrain.group, this.structures.group);
    for (const actor of this.players) {
      this.stylePlayer(actor);
      if (actor.net) actor.net.buf.length = 0;
    }
  }

  leaveTraining(): void {
    if (!this.netId && this.battle) this.changeBattle(null);
  }

  private changeBattle(next: typeof this.battle): void {
    const on = !!next;
    if (next) {
      this.roundScore = 0;
      this.previousTool = this.tool;
      this.tool = "ball";
      this.npcShotAt = this.time + 1.6;
      this.throwCooldown = 0;
      this.lastBattle = next.id;
    } else {
      this.tool = this.previousTool;
    }
    if (next) {
      this.result = "";
      this.points.clear();
    } else {
      const [a, b] = this.totals();
      this.result = this.versus ? (a === b ? "Ничья" : "Победа · " + TEAM_NAMES[a > b ? 0 : 1]) + "  " + a + " : " + b
        : "Тренировка · " + this.roundScore + " очк.";
    }
    this.battle = next;
    this.slow = false;
    this.switchField(on, next?.layout ?? "");
    this.snowPoints.geometry.setDrawRange(0, on ? Math.floor(this.snowCount * 0.42) : this.snowCount);
    this.local.rig.root.position.set(this.local.x, this.local.y, this.local.z);
    this.kick = this.tilt = 0;
    this.eyeHeight = 1.56;
    this.statsT = 1;
    this.shadowAt = 0;
    this.pointer.inside = false;
    this.cursorRing.visible = false;
    this.structures.setGhost(false, this.buildKind, 0, 0, 0, 0);
    this.cancelCharge();
    this.fpsTouch = null;
    this.orbitDrag = null;
    this.pointer.down = false;
    this.pointer.id = -1;
    this.digDrag = false;
    if (this.tunnelDrag) {
      this.tunnelDrag = null;
      this.tunnelPreviewLine.visible = false;
    }
    if (on && !this.netId) {
      const target = this.npcs[0];
      this.camYaw = this.camYawTarget = Math.atan2(target.x - this.local.x, target.z - this.local.z);
    } else if (!on) {
      this.fpsTouch = null;
      if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
      this.pointerLocked = false;
      this.camYaw = this.camYawTarget = this.camYaw + Math.PI;
      this.pointer.inside = false;
    }
    this.local.rig.root.visible = !on && this.local.mode !== "down";
    this.addFeed(
      on
        ? "Снежный бой! Клик — бросок, удерживай для мощного удара. Shift — шаг, F — рывок."
        : `Бой окончен. Твои очки за раунд — ${this.roundScore}.`,
      "info"
    );
    this.sfx.pop();
  }

  /** Brief burst of speed (dodge / dash). Works in every view and on touch. */
  dash(): void {
    if (this.paused || this.dashCd > 0 || this.dashT > 0) return;
    const p = this.local;
    if (p.mode === "down" || p.mode === "rag") return;
    let inX = (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) - (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);
    let inZ = (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0) - (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0);
    inX += this.touchMoveX;
    inZ += this.touchMoveZ;
    const len = Math.hypot(inX, inZ);
    let dx: number;
    let dz: number;
    if (len > 0.12) {
      inX /= len;
      inZ /= len;
      const ry = this.fpsView ? this.camYaw + Math.PI : this.camYaw;
      const c = Math.cos(ry);
      const s = Math.sin(ry);
      dx = inX * c + inZ * s;
      dz = -inX * s + inZ * c;
    } else if (this.fpsView) {
      dx = Math.sin(this.camYaw);
      dz = Math.cos(this.camYaw);
    } else {
      dx = -Math.sin(this.camYaw);
      dz = -Math.cos(this.camYaw);
    }
    const dl = Math.hypot(dx, dz) || 1;
    this.dashDirX = dx / dl;
    this.dashDirZ = dz / dl;
    this.dashT = DASH_TIME;
    this.dashCd = DASH_CD - DASH_TIME;
    if (p.grounded) {
      p.vy = Math.max(p.vy, 2.1);
      p.grounded = false;
    }
    this.sfx.whoosh(0.55);
    this.spawnPuffs(p.x, p.y + 0.2, p.z, 6, 0.55);
    this.shake = Math.max(this.shake, 0.1);
  }

  /** Virtual joystick input (-1..1 screen-space; up = -1 on Z). */
  setTouchMove(x: number, z: number): void {
    const len = Math.hypot(x, z);
    if (len > 1) {
      this.touchMoveX = x / len;
      this.touchMoveZ = z / len;
    } else {
      this.touchMoveX = x;
      this.touchMoveZ = z;
    }
  }

  /** Touch "use / throw" button: acts like primary pointer down. */
  primaryDown(): void {
    if (this.paused) return;
    this.sfx.unlock();
    if (this.fpsView) {
      this.fpsPrimaryDown(-2);
      return;
    }
    if (this.local.mode === "down" || this.local.mode === "rag") return;
    this.tunnelDrag = null;
    this.pointer.inside = true;
    if (this.tool === "ball") {
      const p = this.local;
      const tx = clamp(p.x + Math.sin(p.yaw) * 2.4, -PLAY_HALF + 0.5, PLAY_HALF - 0.5);
      const tz = clamp(p.z + Math.cos(p.yaw) * 2.4, -PLAY_HALF + 0.5, PLAY_HALF - 0.5);
      const fy = this.terrain.surfaceForEntity(tx, tz, p.inTunnel);
      const ball = this.spawnBall(tx, fy + MIN_BALL_R, tz, MIN_BALL_R, "me", false);
      this.grabBall(ball, this.eventTimeStamp());
      if (this.hold) {
        this.hold.tx = tx;
        this.hold.tz = tz;
      }
      return;
    }
    this.pointer.wx = clamp(this.local.x + Math.sin(this.local.yaw) * 3, -PLAY_HALF + 0.8, PLAY_HALF - 0.8);
    this.pointer.wz = clamp(this.local.z + Math.cos(this.local.yaw) * 3, -PLAY_HALF + 0.8, PLAY_HALF - 0.8);
    this.pointer.wy = this.terrain.heightAt(this.pointer.wx, this.pointer.wz);
    this.pointer.down = true;
    this.pointer.id = -2;
    this.beginToolAtPointer(this.eventTimeStamp());
  }

  cancelPrimary(): void {
    this.cancelCharge();
    this.dropHold();
    this.pointer.down = false;
    this.digDrag = false;
    this.tunnelDrag = null;
    this.tunnelPreviewLine.visible = false;
  }

  primaryUp(): void {
    if (this.fpsView) {
      this.fpsPrimaryUp(-2);
      return;
    }
    if (this.pointer.id === -2) {
      this.pointer.down = false;
      this.pointer.id = -1;
      this.endToolDrag();
    }
    if (this.hold) this.releaseHold(this.eventTimeStamp());
  }

  /** Send a quick emote / phrase to everyone in the room (and show it locally). */
  sendEmote(k: number): void {
    const idx = clamp(Math.round(k), 0, EMOTE_TEXTS.length - 1);
    this.spawnEmote(this.local, idx);
    this.sendNet({ t: "emo", k: idx });
    this.sfx.pop();
  }

  private eventTimeStamp(): number {
    return performance.now();
  }

  jump(): void {
    this.jumpBuf = 0.16;
  }

  /** Quick button action: builds the selected structure right in front of the player! */
  quickBuild(kind?: BuildKind): void {
    if (this.fpsView) return;
    const k = kind ?? this.buildKind;
    const dist = k === "igloo" || k === "tower" ? 5.2 : k === "bridge" ? 5.5 : 3.8;
    const wx = clamp(this.local.x + Math.sin(this.local.yaw) * dist, -PLAY_HALF + 3, PLAY_HALF - 3);
    const wz = clamp(this.local.z + Math.cos(this.local.yaw) * dist, -PLAY_HALF + 3, PLAY_HALF - 3);
    this.placeStructure(k, wx, wz, this.local.yaw, true);
  }

  /** Quick button action: smashes nearest snowman/structure or fires a snow shockwave! */
  quickSmash(): void {
    if (this.fpsView) return;
    const px = this.local.x + Math.sin(this.local.yaw) * 3.8;
    const pz = this.local.z + Math.cos(this.local.yaw) * 3.8;
    // Find nearest alive structure/snowman
    let bestX = px;
    let bestZ = pz;
    let bestD = 1e9;
    for (const st of this.structures.structures) {
      if (!st.alive) continue;
      const d = Math.hypot(st.x - this.local.x, st.z - this.local.z);
      if (d < bestD && d < 22) {
        bestD = d;
        bestX = st.x;
        bestZ = st.z;
      }
    }
    this.detonateAt(bestX, this.terrain.heightAt(bestX, bestZ) + 0.8, bestZ, 3.6, 130, true);
  }

  clearField(broadcast = true): void {
    this.dropHold();
    this.cancelCharge();
    if (this.tunnelDrag) {
      this.tunnelDrag = null;
      this.tunnelPreviewLine.visible = false;
    }
    for (const b of this.balls) this.scene.remove(b.mesh);
    this.balls.length = 0;
    this.debris.length = 0;
    this.puffs.length = 0;
    this.structures.clear();
    this.terrain.reset();
    this.local.inTunnel = false;
    this.local.y = this.terrain.heightAt(this.local.x, this.local.z);
    if (broadcast) {
      this.addFeed("Поле расчищено — свежая целина!", "info");
      this.sendNet({ t: "clr" });
    }
  }

  addFeed(text: string, kind: FeedItem["kind"]): void {
    this.feed.push({ id: ++this.feedSeq, text, kind, at: performance.now() });
    if (this.feed.length > 24) this.feed.shift();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener("pointerdown", this.onPointerDown);
    dom.removeEventListener("pointermove", this.onPointerMove);
    dom.removeEventListener("pointerup", this.onPointerUp);
    dom.removeEventListener("pointercancel", this.onPointerUp);
    dom.removeEventListener("pointerleave", this.onPointerLeave);
    dom.removeEventListener("wheel", this.onWheel);
    dom.removeEventListener("contextmenu", this.onContextMenu);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    if (document.pointerLockElement === dom) document.exitPointerLock();
    for (const t of this.emoteTextures.values()) t.dispose();
    this.emoteTextures.clear();
    this.sfx.roll(0);
    this.sfx.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) this.container.removeChild(dom);
  }

  /* ================================================================== */
  /* Networking                                                         */
  /* ================================================================== */

  private sendNet(m: NetMsg): void {
    this.onNetSend?.(m);
  }

  private sendHello(): void {
    this.sendNet({
      t: "hi",
      n: this.local.name,
      c: this.local.suit,
      x: Math.round(this.local.x * 10) / 10,
      z: Math.round(this.local.z * 10) / 10,
      born: this.born,
      host: this.host,
      battle: this.host && this.battle ? { id: this.battle.id, layout: this.battle.layout, roster: this.battle.roster,
        ms: Math.max(0, this.battle.ends - performance.now()) } : undefined,
      sc: this.localScore,
    });
  }

  remotes(): Player3D[] {
    return this.players.filter((p) => !p.isLocal && !p.isNpc);
  }

  private nameFor(netId: string): string {
    if (netId === (this.netId || "me")) return this.local.name;
    return this.remotes().find((p) => p.netId === netId)?.name ?? "Игрок";
  }

  private addRemote(netId: string, name: string, suit: number, x: number, z: number): Player3D {
    const nx = clamp(x, -PLAY_HALF, PLAY_HALF);
    const nz = clamp(z, -PLAY_HALF, PLAY_HALF);
    const p = this.createPlayer("r-" + netId, name || "Игрок", suit, nx, nz, false, false, netId);
    const ny = this.terrain.heightAt(nx, nz);
    p.net = {
      buf: [{ at: this.time, x: nx, y: ny, z: nz, vx: 0, vy: 0, vz: 0, yaw: 0 }],
      at: this.time,
      tmode: "stand",
      tinT: false,
    };
    this.players.push(p);
    if (this.battle && this.host && !this.battle.roster.includes(netId)) {
      this.battle.roster.push(netId);
      this.sendHello();
    }
    this.stylePlayer(p);
    this.addFeed(`${p.name} вышел на 3D-поле!`, "net");
    this.sfx.net();
    return p;
  }

  private removeRemote(p: Player3D): void {
    const idx = this.players.indexOf(p);
    if (idx >= 0) this.players.splice(idx, 1);
    this.scene.remove(p.rig.root);
    this.addFeed(`${p.name} покидает поле.`, "info");
  }

  private removeAllRemotes(): void {
    for (const p of [...this.remotes()]) this.removeRemote(p);
  }

  private sendSnap(to: string): void {
    this.sendNet({
      t: "snap",
      to,
      structures: (this.lobby?.structures ?? this.structures).serialize(),
      tunnels: (this.lobby?.terrain ?? this.terrain).serializeTunnels(),
      balls: (this.lobby?.balls ?? this.balls)
        .filter((b) => b.alive && b.state === "free" && !b.ghost)
        .slice(0, 48)
        .map((b) => ({
          id: b.id,
          x: Math.round(b.x * 100) / 100,
          y: Math.round(b.y * 100) / 100,
          z: Math.round(b.z * 100) / 100,
          r: Math.round(b.r * 100) / 100,
          vx: Math.round(b.vx * 10) / 10,
          vy: Math.round(b.vy * 10) / 10,
          vz: Math.round(b.vz * 10) / 10,
          o: b.ownerId,
        })),
    });
  }

  applyNet(m: NetMsg, from: string): void {
    if (!this.netId || from === this.netId) return;
    if (this.battle && ["bld", "dig", "tun", "tcol", "clr", "dmg", "hitn", "emo"].includes(m.t)) return;
    switch (m.t) {
      case "start":
        if (this.host && this.remotes().some(p => p.netId === from)) this.startBattle(m.layout, true);
        break;
      case "hi": {
        if (m.to && m.to !== this.netId) return;
        let p = this.remotes().find((q) => q.netId === from);
        const isNew = !p;
        if (!p) p = this.addRemote(from, m.n, m.c, m.x ?? 0, m.z ?? 0);
        p.name = m.n || p.name;
        p.suit = safeSuit(m.c ?? 0);
        this.stylePlayer(p);
        this.netScores.set(from, m.sc ?? this.netScores.get(from) ?? 0);
        if (p.net) p.net.at = this.time;
        // Remaining time travels in the heartbeat so late joiners need no shared clock.
        const round = m.battle;
        if (!this.host && m.host && !this.hostId) this.hostId = from;
        if (from === this.hostId && round && round.ms > 0 && validPlan(round.layout) &&
            typeof round.id === "string" && Array.isArray(round.roster) && round.roster.includes(this.netId)) {
          const ends = performance.now() + Math.min(ROUND_MS, round.ms);
          if (this.lastBattle !== round.id) {
            if (this.battle) this.changeBattle(null);
            this.changeBattle({ id: round.id, ends, layout: round.layout, roster: round.roster });
          } else if (this.battle) {
            this.battle.roster = round.roster;
            this.battle.ends = Math.min(this.battle.ends, ends);
            for (const actor of this.players) this.stylePlayer(actor);
          }
        }
        if (isNew) {
          this.sendHello();
          if (this.born < m.born) this.sendSnap(from);
        }
        break;
      }
      case "bye": {
        const p = this.remotes().find((q) => q.netId === from);
        if (p) this.removeRemote(p);
        break;
      }
      case "st": {
        if (m.round !== this.battle?.id) return;
        if (this.battle && Number.isFinite(m.points)) this.points.set(from, clamp(m.points, 0, 1000));
        let p = this.remotes().find((q) => q.netId === from);
        if (!p) p = this.addRemote(from, m.n, m.k, m.x, m.z);
        p.name = m.n || p.name;
        p.suit = safeSuit(m.k ?? 0);
        this.stylePlayer(p);
        const snap = p.net;
        if (snap) {
          if (!snap.buf.length) {
            p.x = clamp(m.x, -PLAY_HALF, PLAY_HALF);
            p.z = clamp(m.z, -PLAY_HALF, PLAY_HALF);
            p.y = clamp(m.y, -10, 20);
          }
          snap.buf.push({
            at: this.time,
            x: clamp(m.x, -PLAY_HALF - 2, PLAY_HALF + 2),
            y: clamp(m.y, -10, 20),
            z: clamp(m.z, -PLAY_HALF - 2, PLAY_HALF + 2),
            vx: clamp(m.vx, -36, 36),
            vy: clamp(m.vy, -36, 36),
            vz: clamp(m.vz, -36, 36),
            yaw: m.yaw,
          });
          if (snap.buf.length > 18) snap.buf.shift();
          snap.at = this.time;
          snap.tmode = m.s;
          snap.tinT = m.inT;
        }
        this.netScores.set(from, m.sc ?? this.netScores.get(from) ?? 0);
        break;
      }
      case "ball": {
        if (m.round !== this.battle?.id) return;
        const r = clamp(m.r, MIN_BALL_R, MAX_BALL_R);
        let b = this.balls.find((q) => q.id === m.id);
        if (b && !b.ghost) return;
        if (!b) b = this.spawnBall(m.x, m.y, m.z, r, from, true, m.id);
        b.alive = true;
        b.state = "free";
        b.age = 0;
        b.contact = false;
        b.x = m.x;
        b.y = m.y;
        b.z = m.z;
        b.r = r;
        b.vx = clamp(m.vx, -45, 45);
        b.vy = clamp(m.vy, -35, 35);
        b.vz = clamp(m.vz, -45, 45);
        b.mesh.scale.setScalar(r);
        b.mesh.position.set(b.x, b.y, b.z);
        break;
      }
      case "brm": {
        const ids = new Set(m.ids);
        for (const b of this.balls) {
          if (ids.has(b.id) && b.ghost) b.alive = false;
        }
        break;
      }
      case "hitp": {
        if (!this.battle || m.round !== this.battle.id || m.to !== this.netId ||
            !this.battle.roster.includes(from) || this.team(from) === this.team(this.netId)) return;
        const dx = m.dx ?? this.local.x - m.x;
        const dz = m.dz ?? this.local.z - m.z;
        const inv = 1 / (Math.hypot(dx, dz) || 1);
        this.applyHit(this.local, dx * inv, dz * inv, clamp(m.imp, 0, 120), !!m.head);
        this.addFeed(`Попадание от ${this.nameFor(from)}!`, "hit");
        break;
      }
      case "hitn": {
        const npc = this.npcs[m.i];
        if (!npc) return;
        const dx = npc.x - m.x;
        const dz = npc.z - m.z;
        const inv = 1 / (Math.hypot(dx, dz) || 1);
        this.applyHit(npc, dx * inv, dz * inv, clamp(m.imp, 0, 120));
        break;
      }
      case "bld": {
        this.placeStructure(m.s.kind, m.s.x, m.s.z, m.s.rot, false, m.s.id, from);
        break;
      }
      case "dmg": {
        this.detonateAt(m.x, m.y, m.z, 2.8, clamp(m.imp, 20, 160), false);
        break;
      }
      case "dig": {
        if (m.d >= 0) this.terrain.carve(m.x, m.z, clamp(m.r, 0.5, 3.2), clamp(m.d, 0.05, 1.4), true, 0.5);
        else this.terrain.deposit(m.x, m.z, clamp(m.r, 0.5, 3.2), clamp(-m.d, 0.05, 1.2));
        break;
      }
      case "tun": {
        const t = this.terrain.createTunnel(m.tun.pts, m.tun.radius, m.tun.id);
        if (t) {
          this.addFeed(`${this.nameFor(from)} прорыл подземный тоннель!`, "dig");
          this.sfx.dig(0.8);
        }
        break;
      }
      case "tcol": {
        const pts = this.terrain.collapseTunnel(m.id);
        for (const [x, y, z] of pts) this.spawnSnowBurst(x, y, z, 5, 4.5);
        break;
      }
      case "snap": {
        if (m.to !== this.netId) return;
        const terrain = this.lobby?.terrain ?? this.terrain;
        const structures = this.lobby?.structures ?? this.structures;
        for (const tun of m.tunnels ?? []) {
          terrain.createTunnel(tun.pts, tun.radius, tun.id);
        }
        for (const st of m.structures ?? []) {
          structures.build(st.kind, st.x, st.z, st.rot, terrain, st.by, st.id);
        }
        if (this.battle) break;
        for (const bw of m.balls ?? []) {
          if (!bw || this.balls.some((q) => q.id === bw.id)) continue;
          const r = clamp(bw.r, MIN_BALL_R, MAX_BALL_R);
          const gb = this.spawnBall(bw.x, bw.y, bw.z, r, bw.o || from, true, bw.id);
          gb.vx = clamp(bw.vx, -45, 45);
          gb.vy = clamp(bw.vy, -35, 35);
          gb.vz = clamp(bw.vz, -45, 45);
        }
        this.addFeed("Постройки, тоннели и снежки синхронизированы.", "net");
        break;
      }
      case "clr": {
        this.clearField(false);
        this.addFeed(`${this.nameFor(from)} расчистил поле.`, "info");
        break;
      }
      case "png": {
        // Latency probe: answer immediately with the original client timestamp
        this.sendNet({ t: "pog", to: from, ts: m.ts });
        break;
      }
      case "pog": {
        if (m.to !== this.netId) return;
        this.pingMs = clamp(Math.round(performance.now() - m.ts), 0, 999);
        break;
      }
      case "emo": {
        const p = this.remotes().find((q) => q.netId === from);
        if (p) this.spawnEmote(p, clamp(Math.round(m.k), 0, EMOTE_TEXTS.length - 1));
        break;
      }
    }
  }

  /* ================================================================== */
  /* Main loop                                                          */
  /* ================================================================== */

  private frame = (now: number): void => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!isFinite(dt) || dt <= 0) return;

    const instFps = 1 / Math.max(0.004, dt);
    this.fpsSmooth = damp(this.fpsSmooth, instFps, 5, Math.min(dt, 0.1));

    if (this.battle && now >= this.battle.ends) this.changeBattle(null);
    dt = Math.min(dt, 0.1);
    if (!this.paused) {
      let rem = dt;
      let guard = 0;
      while (rem > 0.0001 && guard++ < 6) {
        const slice = Math.min(rem, 1 / 60);
        this.step(slice);
        rem -= slice;
      }
    }

    this.shake = Math.max(0, this.shake - dt * 2.8);
    this.updateCamera(dt);
    if (!this.paused) this.updateVisuals(dt);
    this.terrain.flush();
    this.structures.update(dt, this.time);
    this.flushDebrisAndPuffs();
    this.adaptResolution(dt);

    // Shadow rendering has its own budget. Keep the color pass at display rate.
    if (now >= this.shadowAt) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowAt = now + (this.quality === "high" ? 32 : 48);
    }
    this.renderer.render(this.scene, this.camera);

    this.statsT += dt;
    if (this.statsT > (this.charge !== null ? 0.05 : 0.16)) {
      this.statsT = 0;
      this.opts.onStats(this.collectStats());
    }
  };

  /** Dynamic resolution: drops the internal 3D buffer when FPS dips, restores when smooth. */
  private adaptResolution(dt: number): void {
    const fps = this.fpsSmooth;
    if (fps < 46) {
      this.lowFpsT += dt;
      this.highFpsT = 0;
    } else if (fps > 57) {
      this.highFpsT += dt;
      this.lowFpsT = Math.max(0, this.lowFpsT - dt * 0.5);
    } else {
      this.lowFpsT = Math.max(0, this.lowFpsT - dt * 0.35);
      this.highFpsT = 0;
    }
    // Recover rapidly on devices that cannot keep up even at 30 Hz.
    if (fps < 28 && this.lowFpsT > 0.36 && this.dynamicScale > 0.62) {
      this.dynamicScale = 0.62;
      this.renderer.setPixelRatio(this.basePR * this.dynamicScale);
      this.lowFpsT = this.qualityAt = 0;
      return;
    }
    this.qualityAt += dt;
    if (this.qualityAt < 0.85) return;
    this.qualityAt = 0;
    let next = this.dynamicScale;
    if (this.lowFpsT > 0.9 && this.dynamicScale > 0.62) {
      next = Math.max(0.62, this.dynamicScale - 0.12);
      this.lowFpsT = 0;
    } else if (this.highFpsT > 3.6 && this.dynamicScale < 1) {
      next = Math.min(1, this.dynamicScale + 0.07);
      this.highFpsT = 0;
    }
    if (next !== this.dynamicScale) {
      this.dynamicScale = next;
      this.renderer.setPixelRatio(Math.max(0.55, this.basePR * this.dynamicScale));
    }
  }

  private collectStats(): WorldStats3D {
    const peers: PeerInfo[] = this.players
      .filter((p) => !p.isNpc)
      .map((p) => ({
        id: p.isLocal ? this.netId || "local" : p.netId,
        name: p.isLocal ? `${p.name} (ты)` : p.name,
        suit: p.suit,
        score: p.isLocal ? this.localScore : this.netScores.get(p.netId) ?? 0,
        team: this.team(p.isLocal ? this.netId : p.netId),
        isLocal: p.isLocal,
        online: true,
      }));
    return {
      flakes: this.snowCount,
      balls: this.balls.length,
      chunks: this.debris.length,
      structures: this.structures.aliveCount(),
      snowmen: this.structures.aliveSnowmenCount(),
      tunnels: this.terrain.tunnels.length,
      people: peers.length,
      score: this.fpsView ? this.roundScore : this.localScore,
      wind: this.windOn,
      paused: this.paused,
      quality: this.quality,
      tool: this.tool,
      buildKind: this.buildKind,
      digRaise: this.digRaise,
      xray: this.terrain.xrayAll,
      inTunnel: this.local.inTunnel,
      holding: !!this.hold,
      holdRadius: this.hold ? this.hold.ball.r : 0,
      fps: Math.round(this.fpsSmooth),
      selfMode: this.local.mode,
      selfDown: clamp(this.local.downT / (this.local.downTotal || 1), 0, 1),
      feed: this.feed.slice(-6),
      peers,
      fpsView: this.fpsView,
      charging: this.charge !== null,
      charge: this.charge !== null ? clamp(this.charge / CHARGE_TIME, 0, 1) : 0,
      dashCd: clamp(this.dashCd / DASH_CD, 0, 1),
      ping: this.pingMs,
      team: this.team(this.netId),
      teams: this.totals(),
      result: this.result,
      walking: this.walking,
      secondsLeft: this.battle ? Math.max(0, Math.ceil((this.battle.ends - performance.now()) / 1000)) : 0,
    };
  }

  /* ================================================================== */
  /* Simulation Step                                                    */
  /* ================================================================== */

  private step(dt: number): void {
    this.time += dt;
    this.jumpBuf = Math.max(0, this.jumpBuf - dt);

    this.throwCooldown = Math.max(0, this.throwCooldown - dt);
    // Combat timers
    if (this.charge !== null) {
      if (this.local.mode === "down" || this.local.mode === "rag") this.cancelCharge();
      else this.charge = Math.min(CHARGE_TIME, this.charge + dt);
    }
    if (this.dashCd > 0) this.dashCd = Math.max(0, this.dashCd - dt);

    if (this.windOn) {
      this.windX = 1.6 + Math.sin(this.time * 0.23) * 1.1;
      this.windZ = 0.8 + Math.cos(this.time * 0.19) * 0.7;
    } else {
      this.windX = 0;
      this.windZ = 0;
    }

    // Smooth keyboard camera orbit (Q / E) — in FPS mode this turns the character
    if (this.keys.has("KeyQ")) {
      this.camYawTarget += (this.fpsView ? 1.8 : -1.8) * dt;
      if (this.fpsView) this.camYaw = this.camYawTarget;
    }
    if (this.keys.has("KeyE")) {
      this.camYawTarget += (this.fpsView ? -1.8 : 1.8) * dt;
      if (this.fpsView) this.camYaw = this.camYawTarget;
    }

    // 1. Local & NPC & Remote players
    this.stepLocalInput(dt);
    for (const p of this.players) {
      if (p.isLocal) continue;
      if (p.isNpc) { if (!this.versus) this.stepNpc(p, dt); }
      else this.stepRemote(p, dt);
    }
    this.resolveCharacterCollisions();

    if (this.fpsView && !this.netId && this.time >= this.npcShotAt) this.npcThrow();

    // 2. Held snowball & free 3D snowballs
    this.stepHold(dt);
    for (const b of this.balls) {
      if (b.state === "free" && b.alive) this.stepBall(b, dt);
    }
    this.resolveBallCollisions();
    this.cleanupBalls();

    // 3. Digging continuous drag
    if (this.digDrag && this.tool === "dig" && this.pointer.inside) {
      this.applyDigBrush(this.pointer.wx, this.pointer.wz, dt);
    }

    // 4. Debris & Puffs
    this.stepDebris(dt);
    this.stepPuffs(dt);

    // 5. Accumulate snow during exploration
    if (!this.fpsView && Math.random() < 0.35) this.terrain.snowfallTick(0.012, this.local.x, this.local.z, 8);

    // 6. Network heartbeat, latency probe & state sync
    if (this.onNetSend) {
      this.helloAt -= dt;
      if (this.helloAt <= 0) {
        this.helloAt = HELLO_EVERY;
        this.sendHello();
        for (const p of [...this.remotes()]) {
          if (p.net && this.time - p.net.at > PEER_TIMEOUT) this.removeRemote(p);
        }
      }
      const others = this.players.length - this.npcs.length - 1;
      if (others > 0) {
        this.pingTimer -= dt;
        if (this.pingTimer <= 0) {
          this.pingTimer = 1.6;
          this.sendNet({ t: "png", ts: Math.round(performance.now()) });
        }
        this.stateAt -= dt;
        if (this.stateAt <= 0) {
          this.stateAt = STATE_EVERY;
          this.sendState();
        }
      } else {
        this.pingTimer = 0.3;
        this.pingMs = 0;
      }
    }
  }

  /** Apply the final pose once, even when a slow frame needs multiple physics steps. */
  private updateVisuals(dt: number): void {
    this.stepSnowfall();
    this.terrain.updateTunnelCutaways(
      dt,
      this.local.x,
      this.local.z,
      this.local.inTunnel,
      this.pointer.inside ? this.pointer.wx : undefined,
      this.pointer.inside ? this.pointer.wz : undefined
    );

    if (!this.fpsView) this.updateOverlays();
    this.stepEmotes(dt);

    for (const p of this.players) {
      // animateCharacterRig restores visibility on every live frame, including respawn.
      if ((p.isLocal && this.fpsView) || (p.isNpc && this.versus)) continue;
      p.rig.root.position.set(p.x, p.y, p.z);
      const label = p.rig.labelSprite;
      if (label?.visible) {
        const distance = this.camera.position.distanceTo(p.rig.root.position);
        const viewHeight = 2 * distance * Math.tan(this.camera.fov * Math.PI / 360);
        const width = clamp(viewHeight * 108 / this.viewportHeight, 1.3, 6);
        label.scale.set(width, width / 4, 1);
        label.position.y = 2.13 + width * 0.18;
      }
      animateCharacterRig(p.rig, {
        mode: p.mode,
        speed: Math.hypot(p.vx, p.vz),
        runPhase: p.runPhase,
        holding: p.isLocal && !!this.hold,
        digging: p.isLocal && (this.digDrag || !!this.tunnelDrag),
        yaw: p.yaw,
        ragPitch: p.ragPitch,
        ragRoll: p.ragRoll,
        spawnT: p.spawnT,
        t: this.time,
      });
    }
  }

  private sendState(): void {
    const p = this.local;
    this.sendNet({
      t: "st",
      x: Math.round(p.x * 100) / 100,
      y: Math.round(p.y * 100) / 100,
      z: Math.round(p.z * 100) / 100,
      vx: Math.round(p.vx * 10) / 10,
      vy: Math.round(p.vy * 10) / 10,
      vz: Math.round(p.vz * 10) / 10,
      yaw: Math.round(p.yaw * 100) / 100,
      round: this.battle?.id,
      points: this.roundScore,
      tilt: Math.round(p.ragPitch * 100) / 100,
      s: p.mode,
      inT: p.inTunnel,
      c: this.hold ? clamp(this.hold.ball.r / MAX_BALL_R, 0, 1) : 0,
      n: p.name,
      k: p.suit,
      sc: this.localScore,
    });
  }

  /* ================================================================== */
  /* Character Physics & Movement                                       */
  /* ================================================================== */

  private stepLocalInput(dt: number): void {
    const p = this.local;
    if (this.dashT > 0) this.dashT = Math.max(0, this.dashT - dt);
    if (p.mode === "down" || p.mode === "rag") {
      this.dashT = 0;
      this.coyote = 0;
      this.simulateCharacter(p, dt, 0, 0, false);
      return;
    }

    if (this.fpsView) {
      this.camYaw = this.camYawTarget;
      p.yaw = this.camYaw;
    }

    let inX = 0;
    let inZ = 0;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) inX -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) inX += 1;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) inZ -= 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) inZ += 1;
    inX += this.touchMoveX;
    inZ += this.touchMoveZ;

    let wantVx = 0;
    let wantVz = 0;
    const inLen = Math.hypot(inX, inZ);
    if (inLen > 0.04) {
      const k = Math.min(1, inLen) / inLen;
      inX *= k;
      inZ *= k;
      // Rotate movement by current camera yaw so W is always "forward" on screen!
      // In first-person mode the view looks along (sin,cos), so flip the rotation axis.
      const ry = this.fpsView ? this.camYaw + Math.PI : this.camYaw;
      const c = Math.cos(ry);
      const s = Math.sin(ry);
      wantVx = (inX * c + inZ * s) * RUN_SPEED;
      wantVz = (-inX * s + inZ * c) * RUN_SPEED;
    } else if (this.hold && !this.fpsView) {
      // Automatically jog to stay comfortably behind the rolling snowball
      const b = this.hold.ball;
      const dx = b.x - p.x;
      const dz = b.z - p.z;
      const dist = Math.hypot(dx, dz);
      const keep = 1.9 + b.r * 1.15;
      if (dist > keep) {
        const pull = clamp((dist - keep) / 1.8, 0, 1) * RUN_SPEED * 1.05;
        wantVx = (dx / dist) * pull;
        wantVz = (dz / dist) * pull;
      }
    }

    if (this.walking) { wantVx *= 0.385; wantVz *= 0.385; }
    if (this.dashT > 0) {
      wantVx = this.dashDirX * DASH_SPEED;
      wantVz = this.dashDirZ * DASH_SPEED;
    }

    // Jump buffering + coyote time for forgiving platforming across slopes and bridges
    this.coyote = p.grounded ? 0.11 : Math.max(0, this.coyote - dt);
    let jump = false;
    if (this.jumpBuf > 0 && (p.grounded || this.coyote > 0)) {
      jump = true;
      this.jumpBuf = 0;
      this.coyote = 0;
    }

    this.simulateCharacter(p, dt, wantVx, wantVz, jump);

    if (this.dashT > 0 && Math.random() < 0.75) {
      this.spawnPuffs(p.x, p.y + 0.15, p.z, 1, 0.42);
    }

    if (this.fpsView) {
      p.yaw = this.camYaw;
    } else if (this.hold) {
      const dx = this.hold.ball.x - p.x;
      const dz = this.hold.ball.z - p.z;
      if (Math.hypot(dx, dz) > 0.25) {
        p.yaw = lerpAngle(p.yaw, Math.atan2(dx, dz), 12 * dt);
      }
    }
  }

  /** Soft physical body blocking so players & NPCs bump instead of overlapping. */
  private resolveCharacterCollisions(): void {
    const arr = this.players;
    for (let i = 0; i < arr.length; i++) {
      const a = arr[i];
      if (a.mode === "down" || (this.versus && a.isNpc)) continue;
      for (let j = i + 1; j < arr.length; j++) {
        const b = arr[j];
        if ((this.versus && b.isNpc) || b.mode === "down" || Math.abs(a.y - b.y) > 1.2) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        const min = 0.68;
        if (d >= min || d < 0.0001) continue;
        const nx = dx / d;
        const nz = dz / d;
        const push = min - d;
        if (a.isLocal) {
          a.x -= nx * push * 1.45;
          a.z -= nz * push * 1.45;
          b.x += nx * push * 0.45;
          b.z += nz * push * 0.45;
        } else if (b.isLocal) {
          b.x += nx * push * 1.45;
          b.z += nz * push * 1.45;
          a.x -= nx * push * 0.45;
          a.z -= nz * push * 0.45;
        } else {
          a.x -= nx * push * 0.5;
          a.z -= nz * push * 0.5;
          b.x += nx * push * 0.5;
          b.z += nz * push * 0.5;
        }
        a.x = clamp(a.x, -PLAY_HALF, PLAY_HALF);
        a.z = clamp(a.z, -PLAY_HALF, PLAY_HALF);
        b.x = clamp(b.x, -PLAY_HALF, PLAY_HALF);
        b.z = clamp(b.z, -PLAY_HALF, PLAY_HALF);
      }
    }
  }

  private simulateCharacter(
    p: Player3D,
    dt: number,
    wantVx: number,
    wantVz: number,
    jump: boolean
  ): void {
    if (p.mode === "down") {
      p.downT -= dt;
      p.spawnT = 0;
      p.vx = p.vy = p.vz = 0;
      if (p.downT <= 0) this.revivePlayer(p);
      return;
    }

    if (p.spawnT < 1) p.spawnT = Math.min(1, p.spawnT + dt / 0.45);

    if (p.mode === "rag") {
      p.vy -= GRAVITY * dt;
      p.vx *= Math.exp(-0.5 * dt);
      p.vz *= Math.exp(-0.5 * dt);
      p.x = clamp(p.x + p.vx * dt, -PLAY_HALF, PLAY_HALF);
      p.z = clamp(p.z + p.vz * dt, -PLAY_HALF, PLAY_HALF);
      p.y += p.vy * dt;
      p.ragPitch += p.vPitch * dt;
      p.ragRoll += p.vRoll * dt;

      // Ragdoll bounces off solid walls, igloos & snowmen
      const sh = this.structures.collideSphere(p.x, p.y + 0.45, p.z, 0.42);
      if (sh) {
        p.x += sh.nx * sh.pen;
        p.z += sh.nz * sh.pen;
        const vn = p.vx * sh.nx + p.vz * sh.nz;
        if (vn < 0) {
          p.vx -= 1.35 * vn * sh.nx;
          p.vz -= 1.35 * vn * sh.nz;
          p.vx *= 0.55;
          p.vz *= 0.55;
          p.vPitch *= 0.6;
          p.vRoll *= 0.6;
          if (-vn > 3) {
            this.spawnPuffs(p.x, p.y + 0.5, p.z, 3, 0.5);
            this.sfx.thud(0.35);
          }
        }
      }

      const ground = this.terrain.surfaceForEntity(p.x, p.z, p.inTunnel);
      if (p.y <= ground + 0.25) {
        p.y = ground + 0.25;
        if (p.vy < -3.5) {
          this.spawnPuffs(p.x, ground + 0.2, p.z, 5, 0.7);
          if (!this.versus) this.terrain.stampTrack(p.x, p.z, 0.65, 0.16);
          p.vy = -p.vy * 0.22;
        } else {
          p.vy = 0;
        }
        p.vx *= Math.exp(-4.8 * dt);
        p.vz *= Math.exp(-4.8 * dt);
        p.vPitch *= Math.exp(-4.2 * dt);
        p.vRoll *= Math.exp(-4.2 * dt);
        p.grounded = true;
      } else {
        p.grounded = false;
      }

      p.downT -= dt;
      const spd = Math.hypot(p.vx, p.vy, p.vz);
      if (p.downT <= 0 && p.grounded && spd < 1.2) {
        p.mode = "stand";
        p.ragPitch = 0;
        p.ragRoll = 0;
        p.vPitch = p.vRoll = 0;
        this.spawnPuffs(p.x, p.y + 0.2, p.z, 5, 0.55);
      }
      return;
    }

    // --- Normal standing / running / jumping ---
    const wasGrounded = p.grounded;
    const depth = this.terrain.snowDepthAt(p.x, p.z);
    // Exposed packed ice is slippery; deep untouched snow slows you slightly; packed trails & tunnels are faster!
    const onIce = !p.inTunnel && depth < 0.42;
    const snowFactor = p.inTunnel
      ? 1.06
      : onIce
        ? 1.13
        : clamp(1.04 - Math.max(0, depth - 1.9) * 0.08, 0.78, 1.05);

    const accel = p.grounded ? (onIce ? 4.6 : 13) : 4.2;
    p.vx = damp(p.vx, wantVx * snowFactor, accel, dt);
    p.vz = damp(p.vz, wantVz * snowFactor, accel, dt);

    const hSpeed = Math.hypot(p.vx, p.vz);
    if (hSpeed > 0.35) {
      p.yaw = lerpAngle(p.yaw, Math.atan2(p.vx, p.vz), 12 * dt);
    }

    if (jump) {
      p.vy = JUMP_V;
      p.grounded = false;
      p.mode = "air";
      if (p.isLocal) this.sfx.jump();
      this.spawnPuffs(p.x, p.y + 0.1, p.z, 5, 0.5);
    }

    p.vy = Math.max(-32, p.vy - GRAVITY * dt);
    p.x = clamp(p.x + p.vx * dt, -PLAY_HALF, PLAY_HALF);
    p.z = clamp(p.z + p.vz * dt, -PLAY_HALF, PLAY_HALF);
    p.y += p.vy * dt;

    // --- Tunnel portal entry/exit logic ---
    const tunSample = this.terrain.sampleTunnel(p.x, p.z);
    if (!p.inTunnel) {
      // Enter tunnel if walking right into a portal opening near floor elevation
      if (
        tunSample &&
        tunSample.nearPortal &&
        tunSample.dist < tunSample.tunnel.radius * 1.05 &&
        p.y < tunSample.tunnel.floorY + 2.05
      ) {
        p.inTunnel = true;
      }
    } else {
      // Inside a tunnel: keep softly constrained inside tunnel walls unless exiting through portal
      if (!tunSample || tunSample.dist > tunSample.tunnel.radius * 1.25) {
        p.inTunnel = false;
      } else if (!tunSample.nearPortal && tunSample.dist > tunSample.tunnel.radius * 0.78) {
        const dx = p.x - tunSample.cx;
        const dz = p.z - tunSample.cz;
        const d = Math.hypot(dx, dz) || 1;
        const maxR = tunSample.tunnel.radius * 0.78;
        p.x = tunSample.cx + (dx / d) * maxR;
        p.z = tunSample.cz + (dz / d) * maxR;
      }
    }

    // --- Solid structure collision (walls / igloo walls / snowmen) ---
    const hit = this.structures.collideSphere(p.x, p.y + 0.75, p.z, 0.48);
    if (hit && Math.abs(hit.ny) < 0.65) {
      p.x += hit.nx * hit.pen;
      p.z += hit.nz * hit.pen;
    }

    // --- Ground & walkable bridge deck ---
    const terrainY = this.terrain.surfaceForEntity(p.x, p.z, p.inTunnel);
    const deckY = this.structures.walkableDeckY(p.x, p.z, p.y);
    const floorY = Math.max(terrainY, deckY);

    if (p.y <= floorY + 0.04) {
      if (!wasGrounded && p.vy < -5.5) {
        this.spawnPuffs(p.x, floorY + 0.15, p.z, 6, 0.65);
        if (!this.versus) this.terrain.stampTrack(p.x, p.z, 0.52, 0.14);
        if (p.isLocal) this.sfx.thud(clamp(-p.vy / 18, 0.15, 0.7));
      }
      p.y = floorY;
      if (p.vy < 0) p.vy = 0;
      p.grounded = true;
      p.mode = "stand";
    } else if (wasGrounded && p.y - floorY < 0.38 && p.vy <= 0.1) {
      // Smooth step down slopes & arched bridges
      p.y = floorY;
      p.grounded = true;
      p.mode = "stand";
    } else {
      p.grounded = false;
      p.mode = "air";
    }

    // Footprints & snow kick dust
    if (p.grounded && hSpeed > 0.8) {
      p.runPhase += hSpeed * dt * 2.1;
      p.stepAcc += hSpeed * dt;
      const stride = hSpeed > 4.7 ? 1.92 : 1.46;
      if (p.stepAcc > stride) {
        p.stepAcc -= stride;
        if (deckY < terrainY) {
          if (!this.versus) this.terrain.stampTrack(p.x, p.z, 0.38, 0.055);
          this.spawnPuffs(p.x, p.y + 0.08, p.z, 2, 0.3);
        }
        if (p.isLocal) this.sfx.step(clamp(hSpeed / RUN_SPEED, 0.2, 0.9));
      }
    }
  }

  private stepNpc(p: Player3D, dt: number): void {
    const ai = p.ai;
    if (!ai) return;
    if (p.mode === "down" || p.mode === "rag") {
      this.simulateCharacter(p, dt, 0, 0, false);
      return;
    }
    ai.timer -= dt;
    ai.react -= dt;
    let wantVx = 0;
    let wantVz = 0;
    let jump = false;

    if (ai.timer <= 0) {
      ai.timer = rnd(1.8, 4.4);
      if (Math.random() < 0.26) {
        ai.idle = rnd(0.8, 1.8);
      } else {
        ai.idle = 0;
        const a = rnd(0, Math.PI * 2);
        ai.dirX = Math.cos(a);
        ai.dirZ = Math.sin(a);
        ai.speed = rnd(2.8, 4.6);
      }
    }

    if (ai.idle > 0) {
      ai.idle -= dt;
    } else {
      wantVx = ai.dirX * ai.speed;
      wantVz = ai.dirZ * ai.speed;
    }

    // Circle the player at throwing range in training, even on the larger map.
    if (this.battle) {
      const dx = this.local.x - p.x, dz = this.local.z - p.z;
      const distance = Math.hypot(dx, dz) || 1;
      const pursuit = clamp((distance - 10) * 0.75, -3, 6);
      const strafe = Math.sin(this.time * 1.3 + (p === this.npcs[0] ? 0 : Math.PI)) * 2.6;
      wantVx = (pursuit * dx - strafe * dz) / distance;
      wantVz = (pursuit * dz + strafe * dx) / distance;
    }

    // Keep NPCs inside the central arena
    const distCenter = Math.hypot(p.x, p.z);
    if (!this.battle && distCenter > PLAY_HALF - 8) {
      wantVx = (-p.x / distCenter) * ai.speed;
      wantVz = (-p.z / distCenter) * ai.speed;
    }

    // Dodge fast incoming snowballs!
    if (ai.react <= 0) {
      for (const b of this.balls) {
        if (b.state !== "free" || !b.alive) continue;
        const sp = Math.hypot(b.vx, b.vz);
        if (sp < 7) continue;
        const rx = p.x - b.x;
        const rz = p.z - b.z;
        const d = Math.hypot(rx, rz);
        if (d < 7 && d > 0.5 && (rx * b.vx + rz * b.vz) / (sp * d) > 0.65) {
          ai.react = 1.1;
          jump = p.grounded;
          wantVx = (-b.vz / sp) * 6.5;
          wantVz = (b.vx / sp) * 6.5;
          break;
        }
      }
    }

    this.simulateCharacter(p, dt, wantVx, wantVz, jump);
    if (this.battle) p.yaw = Math.atan2(this.local.x - p.x, this.local.z - p.z);
  }

  private stepRemote(p: Player3D, dt: number): void {
    const n = p.net;
    if (!n || n.buf.length === 0) return;
    const buf = n.buf;
    const renderT = this.time - 0.095;
    const first = buf[0];
    const last = buf[buf.length - 1];
    let tx = first.x;
    let ty = first.y;
    let tz = first.z;
    let tvx = first.vx;
    let tvy = first.vy;
    let tvz = first.vz;
    let tYaw = first.yaw;

    if (renderT > last.at) {
      // Slight dead reckoning if the next packet is late (capped to avoid rubber-banding)
      const ahead = Math.min(0.22, renderT - last.at);
      tx = last.x + last.vx * ahead;
      ty = last.y + last.vy * ahead;
      tz = last.z + last.vz * ahead;
      tvx = last.vx;
      tvy = last.vy;
      tvz = last.vz;
      tYaw = last.yaw;
    } else if (renderT > first.at) {
      for (let i = 0; i < buf.length - 1; i++) {
        const a = buf[i];
        const b = buf[i + 1];
        if (renderT <= b.at) {
          const span = Math.max(0.001, b.at - a.at);
          const f = clamp((renderT - a.at) / span, 0, 1);
          tx = a.x + (b.x - a.x) * f;
          ty = a.y + (b.y - a.y) * f;
          tz = a.z + (b.z - a.z) * f;
          tvx = a.vx + (b.vx - a.vx) * f;
          tvy = a.vy + (b.vy - a.vy) * f;
          tvz = a.vz + (b.vz - a.vz) * f;
          tYaw = lerpAngle(a.yaw, b.yaw, f);
          break;
        }
      }
    }

    tx = clamp(tx, -PLAY_HALF - 2, PLAY_HALF + 2);
    tz = clamp(tz, -PLAY_HALF - 2, PLAY_HALF + 2);
    p.x = damp(p.x, tx, 30, dt);
    p.y = damp(p.y, ty, 30, dt);
    p.z = damp(p.z, tz, 30, dt);
    p.vx = damp(p.vx, tvx, 20, dt);
    p.vy = damp(p.vy, tvy, 20, dt);
    p.vz = damp(p.vz, tvz, 20, dt);
    p.yaw = lerpAngle(p.yaw, tYaw, 20 * dt);
    p.mode = n.tmode;
    p.inTunnel = n.tinT;
    p.runPhase += Math.hypot(p.vx, p.vz) * dt * 2.1;
    if (p.mode === "down") p.spawnT = 0;
    else if (p.spawnT < 1) p.spawnT = Math.min(1, p.spawnT + dt / 0.45);
    while (buf.length > 2 && buf[1].at < this.time - 1.3) buf.shift();
  }

  private npcThrow(): void {
    this.npcShotAt = this.time + 0.45;
    const p = this.npcs[this.npcShooter++ % this.npcs.length];
    const target = this.local;
    if (!p.grounded || p.mode !== "stand" || target.mode === "down" || target.mode === "rag") return;
    const dx = target.x - p.x, dz = target.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 2 || d > 22 || target.inTunnel !== p.inTunnel) return;
    const flight = (d - 0.85) / 19;
    const b = this.spawnBall(p.x + dx * 0.85 / d, p.y + 1.5, p.z + dz * 0.85 / d, MIN_BALL_R, p.id);
    b.vx = dx * 19 / d;
    b.vz = dz * 19 / d;
    b.vy = (target.y + rnd(1.05, 1.72) - b.y) / flight + GRAVITY * (flight / 2 + 1 / 120);
    p.yaw = Math.atan2(dx, dz);
    this.sfx.whoosh(0.38);
    this.npcShotAt = this.time + rnd(2.4, 3.6);
  }

  private applyHit(p: Player3D, dirX: number, dirZ: number, power: number, head = false): void {
    if (p.mode === "down") return;
    if (p.isLocal && this.dashT > 0) power *= 0.6; // dash softens incoming hits
    if (p.isLocal) {
      this.opts.onImpact(true, head);
      this.kick = head ? 0.155 : 0.067;
      this.tilt = (dirZ * Math.sin(this.camYaw) - dirX * Math.cos(this.camYaw)) * (head ? 0.18 : 0.08);
      if (head) {
        this.sfx.faceHit();
      }
      this.cancelCharge();
      try {
        if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(head ? [32, 22, 16] : 18);
      } catch {
        /* ignore */
      }
    }
    if (power > 48) {
      // Heavy snowball hit -> burst into snow & cloth pieces!
      p.mode = "down";
      p.downT = p.downTotal = 1.05;
      p.spawnT = 0;
      if (p.isLocal) this.dropHold();
      const suit = outfit(p.suit);
      const jacketHex = parseInt(suit.jacket.slice(1), 16);
      const scarfHex = parseInt(suit.scarf.slice(1), 16);
      for (let i = 0; i < 14; i++) {
        const isCloth = i >= 9;
        this.pushDebris({
          x: p.x + rnd(-0.35, 0.35),
          y: p.y + rnd(0.4, 1.4),
          z: p.z + rnd(-0.35, 0.35),
          vx: dirX * rnd(3, 9) + rnd(-3, 3),
          vy: rnd(3, 9.5),
          vz: dirZ * rnd(3, 9) + rnd(-3, 3),
          size: isCloth ? rnd(0.16, 0.28) : rnd(0.22, 0.42),
          color: isCloth ? (i % 2 ? jacketHex : scarfHex) : 0xeff7ff,
        });
      }
      this.spawnPuffs(p.x, p.y + 0.9, p.z, 12, 1.1);
      if (!p.isLocal || !head) this.sfx.crunch(0.95);
      this.shake = Math.max(this.shake, 0.55);
      this.addFeed(
        p.isLocal
          ? "Тебя разнесло в снежную пыль! Собираемся обратно…"
          : `${p.name} — в снежную пыль!`,
        "break"
      );
      return;
    }

    // Medium hit -> 3D ragdoll knockback tumble!
    p.mode = "rag";
    p.grounded = false;
    p.downT = p.downTotal = 0.34 + clamp(power / 120, 0, 0.32);
    const kb = clamp(power * 0.21, 3, 10);
    p.vx += dirX * kb;
    p.vz += dirZ * kb;
    p.vy = Math.max(p.vy, clamp(power * 0.12, 2.6, 5.2));
    p.vPitch = rnd(6, 11) * (Math.random() < 0.5 ? 1 : -1);
    p.vRoll = rnd(5, 10) * (Math.random() < 0.5 ? 1 : -1);
    if (p.isLocal) {
      this.dropHold();
      this.addFeed("Сбили с ног! Кувыркаемся по снегу…", "hit");
    }
    this.spawnPuffs(p.x, p.y + 0.7, p.z, 8, 0.8);
    if (!p.isLocal || !head) this.sfx.thud(0.7);
    this.shake = Math.max(this.shake, 0.3);
  }

  private revivePlayer(p: Player3D): void {
    p.mode = "stand";
    p.spawnT = 0.05;
    p.ragPitch = p.ragRoll = 0;
    p.vPitch = p.vRoll = 0;
    p.inTunnel = false;
    p.y = this.terrain.heightAt(p.x, p.z);
    if (p.isLocal && this.versus) { this.spawnAtBase(); p.spawnT = 0.05; }
    this.spawnPuffs(p.x, p.y + 0.6, p.z, 10, 0.85);
    if (p.isLocal) {
      this.sfx.chime();
      this.addFeed("Снова на ногах!", "info");
    }
  }

  /* ================================================================== */
  /* 3D Snowball Rolling, Laying, Throwing & Shattering                 */
  /* ================================================================== */

  private spawnBall(
    x: number,
    y: number,
    z: number,
    r: number,
    ownerId: string,
    ghost = false,
    id?: string
  ): Ball3D {
    const mesh = new THREE.Mesh(this.ballGeo, this.ballMat);
    mesh.scale.setScalar(r);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const b: Ball3D = {
      id: id ?? "b" + (++this.ballSeq).toString(36) + shortId(4),
      ownerId,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      r,
      state: "free",
      inTunnel: this.local.inTunnel,
      contact: true,
      age: 0,
      ghost,
      alive: true,
      mesh,
    };
    this.balls.push(b);
    return b;
  }

  private grabBall(b: Ball3D, ts: number): void {
    if (this.hold) this.dropHold();
    b.state = "held";
    b.ghost = false;
    b.ownerId = "me";
    b.vx = b.vy = b.vz = 0;
    this.hold = {
      ball: b,
      tx: b.x,
      tz: b.z,
      vx: 0,
      vz: 0,
      samples: [{ t: ts, x: b.x, z: b.z }],
      lastMoveAt: ts,
    };
    this.sendNet({ t: "brm", ids: [b.id] });
    this.sfx.pop();
  }

  private dropHold(): void {
    if (!this.hold) return;
    const b = this.hold.ball;
    this.hold = null;
    b.state = "free";
    b.vx = this.local.vx * 0.25;
    b.vz = this.local.vz * 0.25;
    b.vy = 0;
    this.trajLine.visible = false;
    this.targetRing.visible = false;
    this.sfx.roll(0);
  }

  private pointerVel3D(h: Hold3D, nowMs: number): { vx: number; vz: number } {
    if (nowMs - h.lastMoveAt > 125) return { vx: 0, vz: 0 };
    const s = h.samples;
    while (s.length > 2 && nowMs - s[0].t > 135) s.shift();
    if (s.length < 2) return { vx: 0, vz: 0 };
    const a = s[0];
    const b = s[s.length - 1];
    const dt = Math.max(0.012, (b.t - a.t) / 1000);
    return { vx: (b.x - a.x) / dt, vz: (b.z - a.z) / dt };
  }

  private computeLaunchVel(vx: number, vz: number, r: number): { vx: number; vy: number; vz: number; isThrow: boolean } {
    const sp = Math.hypot(vx, vz);
    if (!isFinite(sp) || sp < 3.6) {
      // Calm release -> simply lays the snowball on the snowpack
      return { vx: vx * 0.14, vy: 0, vz: vz * 0.14, isThrow: false };
    }
    // Scale throw speed naturally (bigger boulders are heavier but carry huge momentum)
    const maxSpeed = clamp(29 - r * 5.2, 16, 27);
    const k = Math.min(1.15, maxSpeed / sp);
    const outVx = vx * k;
    const outVz = vz * k;
    const hSp = Math.hypot(outVx, outVz);
    const outVy = clamp(hSp * 0.34 + 2.4, 3.2, 12.8);
    return { vx: outVx, vy: outVy, vz: outVz, isThrow: true };
  }

  private releaseHold(ts: number): void {
    const h = this.hold;
    if (!h) return;
    this.hold = null;
    this.trajLine.visible = false;
    this.targetRing.visible = false;
    this.sfx.roll(0);

    const b = h.ball;
    b.state = "free";
    b.age = 0;

    const pv = this.pointerVel3D(h, ts);
    const rawSp = Math.hypot(pv.vx, pv.vz);
    const useVx = rawSp > 2.2 ? pv.vx * 0.8 + h.vx * 0.2 : 0;
    const useVz = rawSp > 2.2 ? pv.vz * 0.8 + h.vz * 0.2 : 0;

    const lv = this.computeLaunchVel(useVx, useVz, b.r);
    b.vx = lv.vx;
    b.vy = lv.vy;
    b.vz = lv.vz;

    if (lv.isThrow) {
      b.y += 0.35; // lift slightly for clean launch
      this.sfx.whoosh(clamp(Math.hypot(b.vx, b.vz) / 24, 0.25, 1));
      this.spawnPuffs(b.x, b.y, b.z, 5, 0.65);
      this.sendNet({
        t: "ball",
        id: b.id,
        x: Math.round(b.x * 100) / 100,
        y: Math.round(b.y * 100) / 100,
        z: Math.round(b.z * 100) / 100,
        r: Math.round(b.r * 100) / 100,
        vx: Math.round(b.vx * 10) / 10,
        vy: Math.round(b.vy * 10) / 10,
        vz: Math.round(b.vz * 10) / 10,
      });
    } else {
      // Gently placed right onto the snow
      const floor = this.terrain.surfaceForEntity(b.x, b.z, b.inTunnel);
      b.y = floor + b.r * 0.88;
      this.sfx.pop();
    }
  }

  private stepHold(dt: number): void {
    const h = this.hold;
    if (!h) return;
    if (this.local.mode === "down" || this.local.mode === "rag") {
      this.dropHold();
      return;
    }

    const b = h.ball;
    const pv = this.pointerVel3D(h, performance.now());
    h.vx = damp(h.vx, clamp(pv.vx, -36, 36), 24, dt);
    h.vz = damp(h.vz, clamp(pv.vz, -36, 36), 24, dt);

    const prevX = b.x;
    const prevZ = b.z;
    const tx = clamp(h.tx, -PLAY_HALF + b.r, PLAY_HALF - b.r);
    const tz = clamp(h.tz, -PLAY_HALF + b.r, PLAY_HALF - b.r);

    b.x = damp(b.x, tx, 22, dt);
    b.z = damp(b.z, tz, 22, dt);
    b.inTunnel = this.local.inTunnel;

    const floorY = this.terrain.surfaceForEntity(b.x, b.z, b.inTunnel);
    b.y = damp(b.y, floorY + b.r * 0.88, 24, dt);

    const dx = b.x - prevX;
    const dz = b.z - prevZ;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.008) {
      // Physical 3D rolling rotation around cross(up, delta)
      _axis.set(dz / dist, 0, -dx / dist).normalize();
      _quat.setFromAxisAngle(_axis, dist / Math.max(0.15, b.r));
      b.mesh.quaternion.premultiply(_quat);

      // Carve snow & grow the 3D snowball!
      const snowHere = this.terrain.snowDepthAt(b.x, b.z);
      if (snowHere > 0.12 && b.r < MAX_BALL_R) {
        const carveDepth = clamp(0.12 + b.r * 0.16, 0.1, 0.34);
        const vol = this.terrain.carve(b.x, b.z, b.r * 1.05, carveDepth * clamp(dist * 1.8, 0.2, 1), false, 0.65);
        // Volume growth formula: V = 4/3 π r³ -> Δr ≈ vol / (4π r²)
        const grow = clamp((vol * 0.38) / Math.max(0.5, 4 * Math.PI * b.r * b.r), 0, 0.045);
        b.r = Math.min(MAX_BALL_R, b.r + grow + dist * 0.032 * clamp((MAX_BALL_R - b.r) / 0.4, 0, 1));
        b.mesh.scale.setScalar(b.r);
      } else {
        this.terrain.stampTrack(b.x, b.z, b.r * 0.95, 0.05);
      }

      if (Math.random() < clamp(dist * 1.4, 0.1, 0.65)) {
        this.spawnPuffs(b.x - dx * 0.6, floorY + 0.12, b.z - dz * 0.6, 1, 0.3 + b.r * 0.28);
      }
      this.sfx.roll(clamp(dist / Math.max(dt, 0.01) / 14 + (b.r / MAX_BALL_R) * 0.3, 0, 1));
    } else {
      this.sfx.roll(0);
    }

    b.mesh.position.set(b.x, b.y, b.z);

    // Live 3D ballistic trajectory arc when flicking fast enough to throw!
    const lv = this.computeLaunchVel(h.vx, h.vz, b.r);
    if (lv.isThrow) {
      this.updateTrajectoryVisual(b.x, b.y + 0.35, b.z, lv.vx, lv.vy, lv.vz, b.r);
    } else {
      this.trajLine.visible = false;
      this.targetRing.visible = false;
    }
  }

  private updateTrajectoryVisual(
    sx: number,
    sy: number,
    sz: number,
    vx: number,
    vy: number,
    vz: number,
    r: number
  ): void {
    const steps = 32;
    const stepDt = 0.045;
    let x = sx;
    let y = sy;
    let z = sz;
    let cvy = vy;
    let hitX = x;
    let hitY = y;
    let hitZ = z;
    let hitFound = false;

    for (let i = 0; i < steps; i++) {
      this.trajPts[i * 3] = x;
      this.trajPts[i * 3 + 1] = y;
      this.trajPts[i * 3 + 2] = z;
      if (!hitFound) {
        cvy -= GRAVITY * stepDt;
        x += vx * stepDt;
        y += cvy * stepDt;
        z += vz * stepDt;
        const gy = this.terrain.surfaceForEntity(x, z, false);
        if (y - r * 0.7 <= gy && cvy < 0) {
          hitX = x;
          hitY = gy + 0.08;
          hitZ = z;
          hitFound = true;
        }
      }
    }

    const posAttr = this.trajLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    this.trajLine.computeLineDistances();
    this.trajLine.visible = true;

    if (hitFound) {
      this.targetRing.position.set(hitX, hitY, hitZ);
      const rs = clamp(0.85 + r * 0.85, 0.9, 2.2);
      this.targetRing.scale.setScalar(rs);
      this.targetRing.visible = true;
    } else {
      this.targetRing.visible = false;
    }
  }

  private stepBall(b: Ball3D, dt: number): void {
    b.age += dt;
    b.vy -= GRAVITY * dt;
    b.vx *= 1 - 0.08 * dt;
    b.vz *= 1 - 0.08 * dt;

    const prevX = b.x;
    const prevY = b.y;
    const prevZ = b.z;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;

    // Arena walls
    const lim = PLAY_HALF - b.r;
    if (b.x < -lim) {
      b.x = -lim;
      b.vx = Math.abs(b.vx) * 0.45;
    } else if (b.x > lim) {
      b.x = lim;
      b.vx = -Math.abs(b.vx) * 0.45;
    }
    if (b.z < -lim) {
      b.z = -lim;
      b.vz = Math.abs(b.vz) * 0.45;
    } else if (b.z > lim) {
      b.z = lim;
      b.vz = -Math.abs(b.vz) * 0.45;
    }

    // Tunnel ceiling check: huge fast boulders can collapse a tunnel roof!
    const tun = this.terrain.sampleTunnel(b.x, b.z);
    if (!b.inTunnel && tun && !tun.nearPortal && tun.dist < tun.tunnel.radius * 1.1) {
      const roofY = this.terrain.surfaceForEntity(b.x, b.z, false);
      if (b.y - b.r <= roofY && b.vy < -9.5 && b.r > 0.65) {
        const pts = this.terrain.collapseTunnel(tun.tunnel.id);
        for (const [tx, ty, tz] of pts) this.spawnSnowBurst(tx, ty, tz, 4, 4.5);
        this.sendNet({ t: "tcol", id: tun.tunnel.id });
        this.addFeed("Огромный снежок обрушил свод тоннеля!", "break");
        this.shatterBall(b);
        return;
      }
    }

    // Terrain & walkable deck collision
    const terrainY = this.terrain.surfaceForEntity(b.x, b.z, b.inTunnel);
    const deckY = this.structures.walkableDeckY(b.x, b.z, b.y);
    const floorY = Math.max(terrainY, deckY);

    if (b.y - b.r * 0.88 <= floorY) {
      if (this.battle) { this.shatterBall(b); return; }
      b.y = floorY + b.r * 0.88;
      this.terrain.normalAt(b.x, b.z, _norm);
      const vn = b.vx * _norm.x + b.vy * _norm.y + b.vz * _norm.z;

      if (vn < 0) {
        const impact = -vn;
        // Hard impact shatters the snowball into flying 3D snow chunks!
        if (impact > 8.8 + b.r * 3.4) {
          this.shatterBall(b);
          return;
        }
        const restitution = b.r > 0.7 ? 0.14 : 0.26;
        b.vx -= (1 + restitution) * vn * _norm.x;
        b.vy -= (1 + restitution) * vn * _norm.y;
        b.vz -= (1 + restitution) * vn * _norm.z;

        if (impact > 3.2) {
          this.sfx.thud(clamp(impact / 14, 0.1, 0.6));
          this.spawnPuffs(b.x, floorY + 0.1, b.z, 4, 0.4 + b.r * 0.4);
          this.terrain.stampTrack(b.x, b.z, b.r * 1.15, 0.12);
        }
      }

      // Slope gravity & snow rolling friction (packed ice / tunnel floor is slick)
      b.vx += _norm.x * GRAVITY * 0.48 * dt;
      b.vz += _norm.z * GRAVITY * 0.48 * dt;
      const onIce = b.inTunnel || this.terrain.snowDepthAt(b.x, b.z) < 0.42;
      const fric = Math.exp(-(onIce ? 0.7 : 1.9 + b.r * 0.5) * dt);
      b.vx *= fric;
      b.vz *= fric;
      if (Math.hypot(b.vx, b.vz) < 0.08) b.vx = b.vz = 0;
      b.contact = true;

      // Free-rolling snowball still leaves a subtle trail and grows slightly
      const dist = Math.hypot(b.x - prevX, b.z - prevZ);
      if (dist > 0.015) {
        _axis.set((b.z - prevZ) / dist, 0, -(b.x - prevX) / dist).normalize();
        _quat.setFromAxisAngle(_axis, dist / Math.max(0.15, b.r));
        b.mesh.quaternion.premultiply(_quat);
        if (b.r < 0.85 && deckY < terrainY) {
          this.terrain.stampTrack(b.x, b.z, b.r * 0.9, 0.04);
          b.r = Math.min(0.85, b.r + dist * 0.008);
          b.mesh.scale.setScalar(b.r);
        }
      }
    } else {
      b.contact = false;
    }

    // Structure / Snowman collision
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    if (sp > 1.2) {
      const sHit = this.structures.collideSphere(b.x, b.y, b.z, b.r);
      if (sHit) {
        b.x += sHit.nx * sHit.pen;
        b.y += sHit.ny * sHit.pen;
        b.z += sHit.nz * sHit.pen;
        const vn = b.vx * sHit.nx + b.vy * sHit.ny + b.vz * sHit.nz;
        if (vn < 0) {
          const imp = -vn * (0.75 + b.r * 1.4) * 2.4;
          b.vx -= 1.4 * vn * sHit.nx;
          b.vy -= 1.4 * vn * sHit.ny;
          b.vz -= 1.4 * vn * sHit.nz;
          b.vx *= 0.65;
          b.vz *= 0.65;

          if (!this.battle && imp > 14 && !b.ghost) {
            this.detonateAt(b.x, b.y, b.z, 1.35 + b.r * 1.3, imp * 1.45, true);
          }
          if (this.battle || -vn > 7.5) {
            this.shatterBall(b);
            return;
          }
        }
      }
    }

    // Character collision (NPCs & friends)
    if (this.battle && sp > 9 && b.alive) {
      for (const p of this.players) {
        if (p.mode === "down" || p.spawnT < 0.55) continue;
        if (b.ownerId === p.id || b.ownerId === p.netId) continue;
        if (this.versus) {
          const owner = b.ownerId === "me" ? this.netId : b.ownerId;
          const target = p.isLocal ? this.netId : p.netId;
          if (p.isNpc || !this.battle.roster.includes(target) || this.team(owner) === this.team(target)) continue;
        }

        // Closest point on the flight segment catches fast shots between physics ticks.
        const sx = b.x - prevX, sy = b.y - prevY, sz = b.z - prevZ;
        const t = clamp(((p.x - prevX) * sx + (p.z - prevZ) * sz +
          (p.y + 1.64 - prevY) * sy) / (sx * sx + sy * sy + sz * sz || 1), 0, 1);
        const dx = prevX + sx * t - p.x, dz = prevZ + sz * t - p.z;
        const height = prevY + sy * t - p.y;
        const d2 = dx * dx + dz * dz;
        const head = height >= 1.37 && d2 + (height - 1.64) ** 2 <= (0.33 + b.r) ** 2;
        if (!head && (height >= 1.37 || height < -b.r || d2 > (0.4 + b.r) ** 2)) continue;

        const inv = 1 / (Math.hypot(b.vx, b.vz) || 1);
        const dirX = b.vx * inv;
        const dirZ = b.vz * inv;
        const power = sp * (0.72 + b.r * 1.5) * (head ? 1.55 : 1);
        if (p.isLocal && !b.ghost && b.ownerId !== "me") this.applyHit(p, dirX, dirZ, power, head);

        if (b.ownerId === "me" && !b.ghost) {
          this.applyHit(p, dirX, dirZ, power, head);
          this.opts.onImpact(false, head);
          this.roundScore += head ? 2 : 1;
          this.points.set(this.netId, this.roundScore);
          this.stateAt = 0;
          this.localScore += head ? 2 : 1;
          if (head) this.sfx.iceCrack();
          if (p.isNpc) {
            this.sendNet({
              t: "hitn",
              i: this.npcs.indexOf(p),
              imp: Math.round(power),
              x: Math.round(b.x * 10) / 10,
              z: Math.round(b.z * 10) / 10,
              by: this.netId || "me",
            });
            this.addFeed(`Точное попадание! ${p.name} в сугробе.`, "hit");
          } else if (!p.isLocal) {
            this.sendNet({
              t: "hitp",
              round: this.battle.id,
              head,
              dx: dirX,
              dz: dirZ,
              to: p.netId,
              imp: Math.round(power),
              x: Math.round(b.x * 10) / 10,
              z: Math.round(b.z * 10) / 10,
              by: this.netId || "me",
            });
            this.addFeed(`Попадание в ${p.name}!`, "hit");
          }
        }

        this.shatterBall(b);
        return;
      }
    }

    b.mesh.position.set(b.x, b.y, b.z);
  }

  private shatterBall(b: Ball3D): void {
    if (!b.alive) return;
    b.alive = false;
    const count = clamp(Math.round(8 + b.r * 16), 8, 28);
    for (let i = 0; i < count; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(1.8, 7.5) + Math.hypot(b.vx, b.vz) * 0.25;
      this.pushDebris({
        x: b.x + Math.cos(a) * b.r * 0.45,
        y: b.y + rnd(-0.1, b.r * 0.4),
        z: b.z + Math.sin(a) * b.r * 0.45,
        vx: b.vx * 0.3 + Math.cos(a) * sp,
        vy: rnd(2.2, 7.5),
        vz: b.vz * 0.3 + Math.sin(a) * sp,
        size: clamp(b.r * rnd(0.2, 0.45), 0.12, 0.42),
        color: 0xeef7ff,
      });
    }
    if (!this.battle) this.terrain.deposit(b.x, b.z, b.r * 1.45, clamp(b.r * 0.22, 0.08, 0.35));
    this.spawnPuffs(b.x, b.y, b.z, clamp(Math.round(6 + b.r * 8), 6, 16), 0.6 + b.r * 0.65);
    this.sfx.crunch(clamp(b.r / 1.1, 0.3, 1));
    this.shake = Math.max(this.shake, clamp(b.r * 0.35, 0.08, 0.45));
    if (!b.ghost) this.sendNet({ t: "brm", ids: [b.id] });
  }

  private resolveBallCollisions(): void {
    const arr = this.balls;
    for (let i = 0; i < arr.length; i++) {
      const a = arr[i];
      if (!a.alive || a.state !== "free") continue;
      for (let j = i + 1; j < arr.length; j++) {
        const b = arr[j];
        if (!b.alive || b.state !== "free") continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const minD = a.r + b.r;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= minD * minD || d2 < 0.0001) continue;

        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const nz = dz / d;
        const ma = a.r * a.r * a.r;
        const mb = b.r * b.r * b.r;
        const sumM = ma + mb;
        const pen = minD - d;

        a.x -= nx * pen * (mb / sumM);
        a.y -= ny * pen * (mb / sumM);
        a.z -= nz * pen * (mb / sumM);
        b.x += nx * pen * (ma / sumM);
        b.y += ny * pen * (ma / sumM);
        b.z += nz * pen * (ma / sumM);

        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz;
        if (vn >= 0) continue;
        const e = 0.42;
        const jimp = (-(1 + e) * vn) / (1 / ma + 1 / mb);
        a.vx -= (jimp * nx) / ma;
        a.vy -= (jimp * ny) / ma;
        a.vz -= (jimp * nz) / ma;
        b.vx += (jimp * nx) / mb;
        b.vy += (jimp * ny) / mb;
        b.vz += (jimp * nz) / mb;

        if (-vn > 11) {
          this.shatterBall(a);
          this.shatterBall(b);
        } else if (-vn > 3.5) {
          this.sfx.pop();
          this.spawnPuffs((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5, 4, 0.5);
        }
      }
    }
  }

  private cleanupBalls(): void {
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      if (!b.alive) {
        this.scene.remove(b.mesh);
        this.balls.splice(i, 1);
      }
    }
    if (this.balls.length > MAX_BALLS) {
      const excess = this.balls.length - MAX_BALLS;
      let removed = 0;
      for (let i = 0; i < this.balls.length && removed < excess; i++) {
        const b = this.balls[i];
        if (b.state === "free") {
          this.terrain.deposit(b.x, b.z, b.r, b.r * 0.15);
          this.scene.remove(b.mesh);
          this.balls.splice(i, 1);
          i--;
          removed++;
        }
      }
    }
  }

  /* ================================================================== */
  /* Structures, Digging & Explosions                                   */
  /* ================================================================== */

  private placeStructure(
    kind: BuildKind,
    wx: number,
    wz: number,
    rot: number,
    broadcast: boolean,
    id?: string,
    by?: string
  ): void {
    const x = clamp(wx, -PLAY_HALF + 2.5, PLAY_HALF - 2.5);
    const z = clamp(wz, -PLAY_HALF + 2.5, PLAY_HALF - 2.5);
    const st = this.structures.build(kind, x, z, rot, this.terrain, by ?? (this.netId || "me"), id);
    if (!st) return;

    const y = this.terrain.heightAt(x, z);
    this.spawnPuffs(x, y + 0.7, z, 12, 1.1);
    this.sfx.build();
    this.addFeed(
      broadcast
        ? `Построено: ${BUILD_META[kind].label}.`
        : `${this.nameFor(by ?? "")}: ${BUILD_META[kind].label}.`,
      "build"
    );

    if (broadcast) {
      this.sendNet({
        t: "bld",
        s: { id: st.id, kind, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, rot: Math.round(rot * 100) / 100, by: this.netId || "me" },
      });
    }
  }

  private detonateAt(
    ix: number,
    iy: number,
    iz: number,
    radius: number,
    power: number,
    broadcast: boolean
  ): void {
    // 1. Check tunnel collapse if clicking directly on a tunnel roof
    const tun = this.terrain.sampleTunnel(ix, iz);
    if (tun && power >= 90 && tun.dist < tun.tunnel.radius * 1.1) {
      const pts = this.terrain.collapseTunnel(tun.tunnel.id);
      for (const [tx, ty, tz] of pts) this.spawnSnowBurst(tx, ty, tz, 5, 5);
      this.sfx.crunch(1);
      this.shake = Math.max(this.shake, 0.55);
      this.addFeed("Свод тоннеля обрушен в открытый ров!", "break");
      if (broadcast) this.sendNet({ t: "tcol", id: tun.tunnel.id });
    }

    // 2. Damage buildings & snowmen
    const res = this.structures.damageAt(ix, iy, iz, radius, power, (sm, dx, dz, pow) =>
      this.shatterSnowman(sm, dx, dz, pow)
    );
    for (const d of res.debris) this.pushDebris(d);

    if (res.hitIce) this.sfx.iceCrack();
    if (res.debris.length > 0 || res.shatteredSnowman) {
      this.sfx.crunch(clamp(power / 100, 0.35, 1));
      this.spawnPuffs(ix, iy, iz, 10, 1.0);
      this.shake = Math.max(this.shake, 0.35);
      if (res.shatteredSnowman && broadcast) {
        this.localScore += 1;
        this.addFeed("Снеговик уничтожен!", "break");
      }
    }

    if (broadcast && res.hitStructureId) {
      this.sendNet({
        t: "dmg",
        id: res.hitStructureId,
        x: Math.round(ix * 10) / 10,
        y: Math.round(iy * 10) / 10,
        z: Math.round(iz * 10) / 10,
        imp: Math.round(power),
        by: this.netId || "me",
      });
    }
  }

  private shatterSnowman(_sm: Snowman3D, _dirX: number, _dirZ: number, _power: number): void {
    // Snowman destruction is now silent: no balls, debris or puffs are spawned.
  }

  private applyDigBrush(wx: number, wz: number, dt: number): void {
    const raise = this.digRaise || this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const r = 1.75;
    const rate = 2.6 * dt;
    if (raise) {
      this.terrain.deposit(wx, wz, r, rate * 0.85);
    } else {
      this.terrain.carve(wx, wz, r, rate, true, 0.65);
    }

    const y = this.terrain.heightAt(wx, wz);
    if (Math.random() < 0.55) {
      this.pushDebris({
        x: wx + rnd(-0.6, 0.6),
        y: y + 0.25,
        z: wz + rnd(-0.6, 0.6),
        vx: rnd(-2.5, 2.5),
        vy: rnd(2.2, 5.2),
        vz: rnd(-2.5, 2.5),
        size: rnd(0.14, 0.28),
        color: 0xe6f3ff,
      });
      this.spawnPuffs(wx, y + 0.15, wz, 2, 0.55);
    }

    if (this.time > this.digSoundAt) {
      this.digSoundAt = this.time + 0.13;
      this.sfx.dig(0.65);
    }
    if (this.time > this.digNetAt) {
      this.digNetAt = this.time + 0.12;
      this.sendNet({
        t: "dig",
        x: Math.round(wx * 10) / 10,
        z: Math.round(wz * 10) / 10,
        r,
        d: raise ? -0.35 : 0.4,
      });
    }
  }

  /* ================================================================== */
  /* Instanced Debris, Puffs & Snowfall                                 */
  /* ================================================================== */

  private pushDebris(d: DebrisSpawn): void {
    if (this.debris.length >= MAX_DEBRIS) this.debris.shift();
    this.debris.push({
      x: d.x,
      y: d.y,
      z: d.z,
      vx: d.vx,
      vy: d.vy,
      vz: d.vz,
      rx: rnd(0, 6.28),
      ry: rnd(0, 6.28),
      rz: rnd(0, 6.28),
      vrx: rnd(-9, 9),
      vry: rnd(-9, 9),
      vrz: rnd(-9, 9),
      size: d.size,
      color: d.color,
      isIce: !!d.isIce,
      life: 1,
      maxLife: rnd(2.4, 4.4),
      settled: false,
    });
  }

  private spawnSnowBurst(x: number, y: number, z: number, n: number, speed: number): void {
    for (let i = 0; i < n; i++) {
      this.pushDebris({
        x: x + rnd(-0.6, 0.6),
        y: y + rnd(-0.2, 0.4),
        z: z + rnd(-0.6, 0.6),
        vx: rnd(-speed, speed),
        vy: rnd(2, speed * 1.1),
        vz: rnd(-speed, speed),
        size: rnd(0.2, 0.42),
        color: 0xeaf5ff,
      });
    }
    this.spawnPuffs(x, y, z, Math.min(8, n), 0.9);
  }

  private spawnPuffs(x: number, y: number, z: number, n: number, scale: number): void {
    for (let i = 0; i < n; i++) {
      if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
      this.puffs.push({
        x: x + rnd(-0.3, 0.3) * scale,
        y: y + rnd(0, 0.3) * scale,
        z: z + rnd(-0.3, 0.3) * scale,
        vx: rnd(-1.6, 1.6) * scale,
        vy: rnd(0.8, 2.8) * scale,
        vz: rnd(-1.6, 1.6) * scale,
        size: rnd(0.2, 0.45) * scale,
        grow: rnd(0.6, 1.4) * scale,
        life: 1,
        maxLife: rnd(0.45, 0.9),
      });
    }
  }

  private stepDebris(dt: number): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt / d.maxLife;
      if (d.life <= 0) {
        this.debris.splice(i, 1);
        continue;
      }
      if (d.settled) continue;

      d.vy -= GRAVITY * 0.85 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.rx += d.vrx * dt;
      d.ry += d.vry * dt;
      d.rz += d.vrz * dt;

      const gy = this.terrain.heightAt(d.x, d.z);
      if (d.y - d.size * 0.45 <= gy) {
        d.y = gy + d.size * 0.45;
        if (d.vy < -2.4) {
          d.vy = -d.vy * 0.25;
          d.vx *= 0.62;
          d.vz *= 0.62;
          d.vrx *= 0.6;
          d.vry *= 0.6;
          d.vrz *= 0.6;
        } else {
          d.vy = 0;
          d.vx *= Math.exp(-7 * dt);
          d.vz *= Math.exp(-7 * dt);
          if (Math.hypot(d.vx, d.vz) < 0.15) {
            d.settled = true;
            if (!this.battle && !d.isIce) this.terrain.deposit(d.x, d.z, d.size * 1.6, d.size * 0.18);
          }
        }
      }
    }
  }

  private stepPuffs(dt: number): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.life -= dt / p.maxLife;
      if (p.life <= 0) {
        this.puffs.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-2.6 * dt);
      p.vy *= Math.exp(-2.2 * dt);
      p.vz *= Math.exp(-2.6 * dt);
    }
  }

  private flushDebrisAndPuffs(): void {
    const nDeb = Math.min(this.debris.length, MAX_DEBRIS);
    if (nDeb > 0) {
      for (let i = 0; i < nDeb; i++) {
        const d = this.debris[i];
        const sc = d.size * clamp(d.life * 2.5, 0.05, 1);
        _dummy.position.set(d.x, d.y, d.z);
        _dummy.rotation.set(d.rx, d.ry, d.rz);
        _dummy.scale.setScalar(sc);
        _dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, _dummy.matrix);
        _color.setHex(d.color);
        this.debrisMesh.setColorAt(i, _color);
      }
      // Upload only the active prefix instead of the whole 520-instance buffer
      const mAttr = this.debrisMesh.instanceMatrix;
      mAttr.clearUpdateRanges();
      mAttr.addUpdateRange(0, nDeb * 16);
      mAttr.needsUpdate = true;
      const cAttr = this.debrisMesh.instanceColor;
      if (cAttr) {
        cAttr.clearUpdateRanges();
        cAttr.addUpdateRange(0, nDeb * 3);
        cAttr.needsUpdate = true;
      }
    }
    this.debrisMesh.count = nDeb;

    const nPuf = Math.min(this.puffs.length, MAX_PUFFS);
    if (nPuf > 0) {
      for (let i = 0; i < nPuf; i++) {
        const p = this.puffs[i];
        const age = 1 - p.life;
        const sc = (p.size + p.grow * age) * clamp(p.life * 1.4, 0, 1);
        _dummy.position.set(p.x, p.y, p.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(Math.max(0.01, sc));
        _dummy.updateMatrix();
        this.puffMesh.setMatrixAt(i, _dummy.matrix);
      }
      const pm = this.puffMesh.instanceMatrix;
      pm.clearUpdateRanges();
      pm.addUpdateRange(0, nPuf * 16);
      pm.needsUpdate = true;
    }
    this.puffMesh.count = nPuf;
  }

  private stepSnowfall(): void {
    // Fully GPU-driven: just feed the uniforms, zero per-particle CPU work.
    const u = this.snowMat.uniforms;
    u.uTime.value = this.time;
    (u.uWind.value as THREE.Vector2).set(this.windX, this.windZ);
    (u.uCenter.value as THREE.Vector2).set(this.camTarget.x, this.camTarget.z);
    u.uPR.value = this.renderer.getPixelRatio() * (this.fpsView ? 0.55 : 1);
  }

  /* ---------------- Emotes ---------------- */

  private emoteTexture(k: number): THREE.CanvasTexture {
    let tex = this.emoteTextures.get(k);
    if (tex) return tex;
    const text = EMOTE_TEXTS[clamp(Math.round(k), 0, EMOTE_TEXTS.length - 1)] ?? EMOTE_TEXTS[0];
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 64;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, 256, 64);
    g.fillStyle = "rgba(7, 16, 30, 0.88)";
    g.beginPath();
    g.roundRect(8, 8, 240, 48, 24);
    g.fill();
    g.strokeStyle = "rgba(190, 226, 255, 0.55)";
    g.lineWidth = 2;
    g.stroke();
    g.font = "600 26px Manrope, system-ui, sans-serif";
    g.fillStyle = "#f2f9ff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 128, 33, 224);
    tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.emoteTextures.set(k, tex);
    return tex;
  }

  private spawnEmote(owner: Player3D, k: number): void {
    const idx = clamp(Math.round(k), 0, EMOTE_TEXTS.length - 1);
    if (this.emotes.length >= 18) {
      const old = this.emotes.shift();
      if (old) {
        this.scene.remove(old.sprite);
        (old.sprite.material as THREE.SpriteMaterial).dispose();
      }
    }
    const mat = new THREE.SpriteMaterial({
      map: this.emoteTexture(idx),
      transparent: true,
      depthWrite: false,
      depthTest: false,
      opacity: 0,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 30;
    sprite.position.set(owner.x, owner.y + 2.3, owner.z);
    sprite.scale.set(3.0, 0.75, 1);
    this.scene.add(sprite);
    this.emotes.push({ sprite, owner, start: this.time, until: this.time + 2.4 });
  }

  private stepEmotes(_dt: number): void {
    for (let i = this.emotes.length - 1; i >= 0; i--) {
      const e = this.emotes[i];
      if (this.time > e.until || this.players.indexOf(e.owner) === -1) {
        this.scene.remove(e.sprite);
        (e.sprite.material as THREE.SpriteMaterial).dispose();
        this.emotes.splice(i, 1);
        continue;
      }
      const p = e.owner;
      const age = Math.max(0, this.time - e.start);
      const pop = clamp(age / 0.16, 0, 1);
      const fade = clamp((e.until - this.time) / 0.45, 0, 1);
      e.sprite.position.set(p.x, p.y + 2.25 + Math.min(age, 0.55) * 0.16 + Math.sin(this.time * 3 + e.start) * 0.035, p.z);
      const s = 0.68 + 0.32 * (1 - Math.pow(1 - pop, 3));
      e.sprite.scale.set(3.0 * s, 0.75 * s, 1);
      (e.sprite.material as THREE.SpriteMaterial).opacity = pop * fade;
    }
  }

  /* ---------------- First-person helpers ---------------- */

  private cancelCharge(): void {
    this.charge = null;
    this.chargeByPointer = -1;
    if (this.viewBall) this.viewBall.visible = false;
    this.sfx.roll(0);
  }

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    if (this.pointerLocked) this.fpsTouch = null;
    else this.cancelCharge();
  };

  private requestLock(): void {
    if (!this.fpsView || this.pointerLocked || COARSE_POINTER) return;
    try {
      const res = this.renderer.domElement.requestPointerLock() as unknown;
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch(() => {
          /* pointer lock denied — fallback drag-look still works */
        });
      }
    } catch {
      /* ignore */
    }
  }

  private applyLook(dx: number, dy: number, sens = 0.0024): void {
    if (!this.fpsView) return;
    this.camYawTarget -= dx * sens;
    this.camYaw = this.camYawTarget;
    this.fpsPitch = clamp(this.fpsPitch - dy * sens * 0.9, -1.1, 1.1);
  }

  private fpsPrimaryDown(pointerId: number): void {
    if (this.paused || this.throwCooldown > 0 || this.charge !== null) return;
    if (this.local.mode === "down" || this.local.mode === "rag") return;
    this.statsT = 1;
    this.charge = 0;
    this.chargeByPointer = pointerId;
    this.viewBall.visible = true;
  }

  private fpsPrimaryUp(pointerId: number): void {
    if (this.charge !== null && this.chargeByPointer === pointerId) this.releaseFpsThrow();
  }

  private releaseFpsThrow(): void {
    this.statsT = 1;
    const held = this.charge;
    this.charge = null;
    this.chargeByPointer = -1;
    this.viewBall.visible = false;
    this.sfx.roll(0);
    const p = this.local;
    if (p.mode === "down" || p.mode === "rag" || held === null) return;

    const u = clamp(held / CHARGE_TIME, 0, 1);
    const power = 0.3 + 0.7 * u;
    const r = MIN_BALL_R + 0.16 * u;
    const speed = 27 + 11 * u;
    const cp = Math.cos(this.fpsPitch);
    const dx = Math.sin(this.camYaw) * cp;
    const dy = Math.sin(this.fpsPitch);
    const dz = Math.cos(this.camYaw) * cp;
    // Zero the crosshair at 9 m. Longer throws still drop under gravity.
    const sx = clamp(p.x + dx * 0.78, -PLAY_HALF + r, PLAY_HALF - r);
    const sz = clamp(p.z + dz * 0.78, -PLAY_HALF + r, PLAY_HALF - r);
    const sy = Math.max(p.y + 1.56 + dy * 0.78, this.terrain.surfaceForEntity(sx, sz, p.inTunnel) + r);
    const b = this.spawnBall(sx, sy, sz, r, "me");
    b.vx = dx * speed;
    b.vy = dy * speed + GRAVITY * (4.1 / speed + 1 / 120) * cp;
    b.vz = dz * speed;
    this.throwCooldown = 0.22;
    this.kick = 0.023 + 0.02 * u;
    this.sendNet({
      t: "ball",
      round: this.battle?.id,
      id: b.id,
      x: Math.round(sx * 100) / 100,
      y: Math.round(sy * 100) / 100,
      z: Math.round(sz * 100) / 100,
      r: Math.round(r * 100) / 100,
      vx: Math.round(b.vx * 10) / 10,
      vy: Math.round(b.vy * 10) / 10,
      vz: Math.round(b.vz * 10) / 10,
    });
    this.sfx.whoosh(clamp(0.35 + power * 0.65, 0, 1));
    this.spawnPuffs(sx, sy - 0.25, sz, 2, 0.18);
    this.shake = Math.max(this.shake, 0.05 + 0.08 * power);
  }

  /* ================================================================== */
  /* Overlays & Camera                                                  */
  /* ================================================================== */

  private updateOverlays(): void {
    // Structure build ghost
    const showGhost = this.tool === "build" && this.pointer.inside && !this.orbitDrag;
    this.structures.setGhost(
      showGhost,
      this.buildKind,
      this.pointer.wx,
      this.terrain.heightAt(this.pointer.wx, this.pointer.wz),
      this.pointer.wz,
      this.buildRot
    );

    // Ground cursor ring for dig / tunnel / break / ball
    if (this.pointer.inside && !showGhost && !this.hold && !this.orbitDrag) {
      const y = this.terrain.surfaceForEntity(this.pointer.wx, this.pointer.wz, this.local.inTunnel);
      this.cursorRing.position.set(this.pointer.wx, y + 0.08, this.pointer.wz);
      const col =
        this.tool === "break"
          ? 0xff9a82
          : this.tool === "tunnel"
            ? 0x76d6ff
            : this.tool === "dig"
              ? this.digRaise
                ? 0x9ef0c8
                : 0xffd594
              : 0xd8eeff;
      (this.cursorRing.material as THREE.MeshBasicMaterial).color.setHex(col);
      const sc = this.tool === "dig" ? 3.2 : this.tool === "tunnel" ? 2.8 : this.tool === "break" ? 2.6 : 1.0;
      this.cursorRing.scale.setScalar(sc);
      this.cursorRing.visible = true;
    } else {
      this.cursorRing.visible = false;
    }
  }

  private updateCamera(dt: number): void {
    const p = this.local;
    if (this.fpsView) {
      // --- First-person camera at eye height, aiming along yaw + pitch ---
      this.camYaw = this.camYawTarget;
      const motion = !REDUCED_MOTION.matches;
      const eye = motion && p.mode === "down" ? 0.76 : motion && p.mode === "rag" ? 1.09 : 1.56;
      this.eyeHeight = damp(this.eyeHeight, eye, 13, dt);
      const groundY = this.terrain.surfaceForEntity(p.x, p.z, p.inTunnel);
      const speed = Math.hypot(p.vx, p.vz);
      const bob = motion && p.grounded ? Math.sin(p.runPhase * 2) * 0.021 * clamp(speed / RUN_SPEED, 0, 1) : 0;
      this.camera.position.set(p.x, Math.max(groundY + 0.35, p.y + this.eyeHeight + bob), p.z);
      this.camera.rotation.set(this.fpsPitch + (motion ? this.kick : 0), this.camYaw + Math.PI, motion ? this.tilt : 0, "YXZ");
      this.kick *= Math.exp(-16 * dt);
      this.tilt *= Math.exp(-11 * dt);
      this.camera.updateMatrixWorld();
      this.camTarget.set(p.x, p.y + 0.9, p.z);

      if (dt > 0) {
        const targetFov = !motion ? FPS_FOV : FPS_FOV + (this.dashT > 0 ? 9 : 0) - (this.charge !== null ? 2.5 * (this.charge / CHARGE_TIME) : 0);
        this.fpsFov = damp(this.fpsFov, targetFov, 12, dt);
        if (Math.abs(this.camera.fov - this.fpsFov) > 0.02) {
          this.camera.fov = this.fpsFov;
          this.camera.updateProjectionMatrix();
        }
      }

      // Far-view first-person snowball held in the lower-right of the screen
      if (this.viewBall.visible) {
        const u = this.charge !== null ? clamp(this.charge / CHARGE_TIME, 0, 1) : 0;
        const side = Math.min(0.43, this.camera.aspect * 0.41);
        const size = Math.min(1, this.camera.aspect * 1.14);
        this.viewBall.position.set(side, -0.36 + 0.045 * u, -0.77);
        this.viewBall.rotation.set(0.2, this.time * 0.9, 0.3);
        this.viewBall.scale.setScalar((0.14 + 0.075 * u) * size);
      }

      this.moonLight.target.position.set(p.x, 0, p.z);
      this.moonLight.position.set(p.x + 26, 42, p.z - 20);
      return;
    }

    this.camYaw = damp(this.camYaw, this.camYawTarget, 9, dt);
    this.camDist = damp(this.camDist, this.camDistTarget, 8, dt);

    // Follow player gently, slightly leaning toward held snowball
    const tx = this.hold ? this.local.x * 0.65 + this.hold.ball.x * 0.35 : this.local.x;
    const tz = this.hold ? this.local.z * 0.65 + this.hold.ball.z * 0.35 : this.local.z;
    const ty = this.local.y + 0.7;

    this.camTarget.x = damp(this.camTarget.x, tx, 6.5, dt);
    this.camTarget.y = damp(this.camTarget.y, ty, 6.5, dt);
    this.camTarget.z = damp(this.camTarget.z, tz, 6.5, dt);

    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist;
    const shakeAmp = REDUCED_MOTION.matches ? 0 : this.shake * 0.45;
    const shx = shakeAmp ? (Math.random() - 0.5) * shakeAmp : 0;
    const shy = shakeAmp ? (Math.random() - 0.5) * shakeAmp : 0;

    this.camera.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * horiz + shx,
      this.camTarget.y + vert + shy,
      this.camTarget.z + Math.cos(this.camYaw) * horiz
    );
    this.camera.rotation.order = "XYZ";
    this.camera.lookAt(this.camTarget);

    if (dt > 0) {
      this.fpsFov = damp(this.fpsFov, ORBIT_FOV, 9, dt);
      if (Math.abs(this.camera.fov - this.fpsFov) > 0.02) {
        this.camera.fov = this.fpsFov;
        this.camera.updateProjectionMatrix();
      }
    }

    // Keep shadow frustum centered on player for crisp shadows everywhere!
    this.moonLight.target.position.set(this.camTarget.x, 0, this.camTarget.z);
    this.moonLight.position.set(this.camTarget.x + 26, 42, this.camTarget.z - 20);
  }

  private resize(): void {
    const w = this.container.clientWidth || window.innerWidth || 1;
    const h = this.container.clientHeight || window.innerHeight || 1;
    this.viewportHeight = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /* ================================================================== */
  /* Pointer & Keyboard Input                                           */
  /* ================================================================== */

  private raycastTerrain(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.camera);

    // Overhead pitch is bounded, so sample the height field along the ray
    // then refine the first crossing instead of testing 32k triangles per move.
    const ray = _raycaster.ray;
    const pt = _hitPt;
    for (let t = 0.5; t <= 100; t += 0.5) {
      ray.at(t, pt);
      if (pt.y > this.terrain.heightAt(pt.x, pt.z)) continue;
      let lo = t - 0.5, hi = t;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        ray.at(mid, pt);
        if (pt.y > this.terrain.heightAt(pt.x, pt.z)) lo = mid;
        else hi = mid;
      }
      this.pointer.wx = clamp(pt.x, -PLAY_HALF + 0.5, PLAY_HALF - 0.5);
      this.pointer.wy = pt.y;
      this.pointer.wz = clamp(pt.z, -PLAY_HALF + 0.5, PLAY_HALF - 0.5);
      return true;
    }
    // Fallback to horizontal plane at player's feet
    _plane.constant = -this.local.y;
    if (_raycaster.ray.intersectPlane(_plane, _hitPt)) {
      this.pointer.wx = clamp(_hitPt.x, -PLAY_HALF + 0.5, PLAY_HALF - 0.5);
      this.pointer.wy = _hitPt.y;
      this.pointer.wz = clamp(_hitPt.z, -PLAY_HALF + 0.5, PLAY_HALF - 0.5);
      return true;
    }
    return false;
  }

  private eventTime(e: PointerEvent): number {
    return typeof e.timeStamp === "number" && e.timeStamp > 0 ? e.timeStamp : performance.now();
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.paused || this.blocked) return;
    this.sfx.unlock();
    this.pointer.inside = !this.fpsView;
    this.pointer.sx = e.clientX;
    this.pointer.sy = e.clientY;
    this.lastPointerType = e.pointerType || "mouse";

    // First-person mode: touch drag looks around, first mouse click grabs pointer lock
    if (this.fpsView) {
      if (e.pointerType === "touch") {
        if (!this.fpsTouch || this.fpsTouch.id !== e.pointerId) {
          this.fpsTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, at: performance.now() };
        }
        return;
      }
      if (!this.pointerLocked) {
        this.fpsTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, at: performance.now() };
        this.requestLock();
      }
      if (e.button === 0) this.fpsPrimaryDown(e.pointerId);
      return;
    }

    // Right or Middle mouse button -> smooth 3D camera orbit!
    if (e.button === 2 || e.button === 1) {
      this.orbitDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        this.renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      return;
    }
    if (e.button !== 0 || this.paused) return;

    this.pointer.down = true;
    this.pointer.id = e.pointerId;
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!this.raycastTerrain(e.clientX, e.clientY)) return;

    const ts = this.eventTime(e);

    this.beginToolAtPointer(ts);
  };

  private beginToolAtPointer(ts: number): void {
    const wx = this.pointer.wx;
    const wz = this.pointer.wz;
    if (this.tool === "build") {
      this.placeStructure(this.buildKind, wx, wz, this.buildRot, true);
      return;
    }
    if (this.tool === "break") {
      const y = this.terrain.heightAt(wx, wz) + 0.7;
      this.detonateAt(wx, y, wz, 3.4, 130, true);
      // Also shatter any nearby snowballs
      for (const b of this.balls) {
        if (b.alive && b.state === "free" && !b.ghost && Math.hypot(b.x - wx, b.z - wz) < 3.4 + b.r) this.shatterBall(b);
      }
      this.terrain.carve(wx, wz, 2.2, 0.45, true, 0.7);
      return;
    }
    if (this.tool === "dig") {
      this.digDrag = true;
      this.applyDigBrush(wx, wz, 0.08);
      return;
    }
    if (this.tool === "tunnel") {
      this.tunnelDrag = [[wx, wz]];
      this.updateTunnelPreview();
      return;
    }
    // Default tool: "ball" (Снежки)
    if (this.local.mode === "down" || this.local.mode === "rag") return;

    // 1) Pick up an existing resting snowball near pointer
    let best: Ball3D | null = null;
    let bestD = 1e9;
    for (const b of this.balls) {
      if (!b.alive || b.ghost || b.state !== "free") continue;
      const d = Math.hypot(b.x - wx, b.z - wz);
      if (d < b.r + 1.1 && d < bestD) {
        best = b;
        bestD = d;
      }
    }
    if (best) {
      this.grabBall(best, ts);
      if (this.hold) {
        this.hold.tx = wx;
        this.hold.tz = wz;
      }
      return;
    }

    // 2) Scoop a fresh 3D snowball right where clicked!
    const fy = this.terrain.surfaceForEntity(wx, wz, this.local.inTunnel);
    const ball = this.spawnBall(wx, fy + MIN_BALL_R, wz, MIN_BALL_R, "me", false);
    this.grabBall(ball, ts);
    this.terrain.carve(wx, wz, 0.55, 0.14, false, 0.5);
    this.spawnPuffs(wx, fy + 0.15, wz, 4, 0.45);
  }

  /** Finish a tool drag started by beginToolAtPointer (touch "use" button path). */
  private endToolDrag(): void {
    this.pointer.down = false;
    this.pointer.id = -1;
    this.digDrag = false;
    if (this.tunnelDrag) {
      const path = this.tunnelDrag;
      this.tunnelDrag = null;
      this.tunnelPreviewLine.visible = false;
      if (path.length >= 3) {
        const tun = this.terrain.createTunnel(path, 1.65);
        if (tun) {
          for (const [x, z] of tun.pts) {
            this.spawnSnowBurst(x, tun.floorY + 1.0, z, 2, 3.2);
          }
          this.sfx.dig(0.95);
          this.sfx.chime();
          this.addFeed("Подземный тоннель прорыт! Заходи в ледяную арку или жми T.", "dig");
          this.sendNet({
            t: "tun",
            tun: {
              id: tun.id,
              pts: tun.pts.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]),
              radius: tun.radius,
            },
          });
        }
      } else {
        this.addFeed("Проведи линию подлиннее, чтобы вырыть подземный тоннель.", "info");
      }
      return;
    }
    if (this.hold) {
      this.releaseHold(this.eventTimeStamp());
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    this.pointer.inside = !this.fpsView;

    if (this.fpsView) {
      if (this.paused) return;
      if (this.pointerLocked && (e.movementX !== 0 || e.movementY !== 0)) {
        this.applyLook(e.movementX, e.movementY);
        return;
      }
      if (this.fpsTouch && this.fpsTouch.id === e.pointerId) {
        const dx = e.clientX - this.fpsTouch.x;
        const dy = e.clientY - this.fpsTouch.y;
        this.fpsTouch.x = e.clientX;
        this.fpsTouch.y = e.clientY;
        if (dx !== 0 || dy !== 0) this.fpsTouch.moved = true;
        this.applyLook(dx, dy, e.pointerType === "touch" ? 0.005 : 0.0024);
      }
      return;
    }

    if (this.orbitDrag && this.orbitDrag.id === e.pointerId) {
      const dx = e.clientX - this.orbitDrag.x;
      const dy = e.clientY - this.orbitDrag.y;
      this.orbitDrag.x = e.clientX;
      this.orbitDrag.y = e.clientY;
      this.camYawTarget -= dx * 0.0075;
      this.camPitch = clamp(this.camPitch + dy * 0.0045, 0.46, 1.32);
      return;
    }

    if (!this.raycastTerrain(e.clientX, e.clientY)) return;
    const { wx, wz } = this.pointer;

    if (this.hold && this.pointer.down && (this.pointer.id === e.pointerId || e.pointerType === "mouse")) {
      const h = this.hold;
      h.tx = wx;
      h.tz = wz;
      const ts = this.eventTime(e);
      h.samples.push({ t: ts, x: wx, z: wz });
      if (h.samples.length > 16) h.samples.shift();
      h.lastMoveAt = ts;
      return;
    }

    if (this.tunnelDrag && this.pointer.down) {
      const last = this.tunnelDrag[this.tunnelDrag.length - 1];
      if (Math.hypot(wx - last[0], wz - last[1]) > 0.85 && this.tunnelDrag.length < 48) {
        this.tunnelDrag.push([wx, wz]);
        this.updateTunnelPreview();
      }
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.fpsView) {
      if (this.fpsTouch && this.fpsTouch.id === e.pointerId) {
        const tap = !this.fpsTouch.moved && performance.now() - this.fpsTouch.at < 260;
        this.fpsTouch = null;
        if (tap && e.pointerType === "touch" && e.type !== "pointercancel") this.fpsPrimaryDown(e.pointerId);
      }
      if (e.type === "pointercancel") this.cancelCharge();
      else this.fpsPrimaryUp(e.pointerId);
      return;
    }
    if (this.orbitDrag && this.orbitDrag.id === e.pointerId) {
      this.orbitDrag = null;
      return;
    }
    if (!this.pointer.down || (this.pointer.id !== e.pointerId && this.lastPointerType !== "mouse")) return;
    this.endToolDrag();
  };

  private onPointerLeave = (): void => {
    this.pointer.inside = false;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoomCamera(e.deltaY * 0.015);
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private updateTunnelPreview(): void {
    const path = this.tunnelDrag;
    if (!path || path.length < 2) {
      this.tunnelPreviewLine.visible = false;
      return;
    }
    const n = Math.min(path.length, 64);
    for (let i = 0; i < n; i++) {
      const [x, z] = path[i];
      this.tunnelPreviewPts[i * 3] = x;
      this.tunnelPreviewPts[i * 3 + 1] = this.terrain.heightAt(x, z) + 0.35;
      this.tunnelPreviewPts[i * 3 + 2] = z;
    }
    this.tunnelPreviewLine.geometry.setDrawRange(0, n);
    (this.tunnelPreviewLine.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    this.tunnelPreviewLine.visible = true;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (this.blocked || tag === "INPUT" || tag === "TEXTAREA") return;
    if (MOVE_KEYS.has(e.code)) e.preventDefault();
    this.sfx.unlock();
    this.keys.add(e.code);

    if (e.code === "Space" && !e.repeat) this.jumpBuf = 0.16;
    if (e.code === "Escape" && this.hold) this.dropHold();
    if (e.code === "KeyR" && !e.repeat) this.rotateBuild();
    if (e.code === "KeyT" && !e.repeat) this.toggleXray();
    if (e.code === "KeyF" && !e.repeat) this.dash();
    if (e.code === "Digit1") this.setTool("ball");
    if (e.code === "Digit2") this.setTool("dig");
    if (e.code === "Digit3") this.setTool("tunnel");
    if (e.code === "Digit4") this.setTool("build");
    if (e.code === "Digit5") this.setTool("break");
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.cancelPrimary();
    this.fpsTouch = null;
    this.setTouchMove(0, 0);
    this.slow = false;
    this.keys.clear();
    this.orbitDrag = null;
  };

  private onResize = (): void => {
    this.resize();
  };
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * clamp(t, 0, 1);
}
