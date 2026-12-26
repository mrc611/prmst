import * as THREE from "three";
import { clamp, damp, fbm1, shortId } from "./util";
import type { ProceduralTextures } from "./textures3d";
import type { TunnelWire } from "./protocol";

export const TERRAIN_SIZE = 108;
export const PLAY_HALF = 48;
export const GRID = 128;
const VERTS = GRID + 1;
const CELL = TERRAIN_SIZE / GRID;

export interface Tunnel {
  id: string;
  pts: Array<[number, number]>;
  radius: number;
  floorY: number;
  roofMesh: THREE.Mesh;
  roofMat: THREE.MeshStandardMaterial;
  archGroup: THREE.Group;
  lights: THREE.PointLight[];
  opacity: number;
  targetOpacity: number;
  hp: number;
  alive: boolean;
  // Precomputed path data for allocation-free spatial queries
  segLens: number[];
  totalLen: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Allocation-free tunnel query scratch (cloning not needed; consumers copy what they keep). */
export function createTunnelSample(): TunnelSample {
  return {
    tunnel: null as unknown as Tunnel,
    dist: 0,
    along: 0,
    totalLen: 0,
    nearPortal: false,
    cx: 0,
    cz: 0,
    tx: 0,
    tz: 0,
  };
}
const _sampleScratch = createTunnelSample();
const _cutHover = createTunnelSample();
const _cutPlayer = createTunnelSample();

export interface TunnelSample {
  tunnel: Tunnel;
  dist: number;
  along: number;
  totalLen: number;
  nearPortal: boolean;
  cx: number;
  cz: number;
  tx: number;
  tz: number;
}

/**
 * 3D Deformable snowpack + underground vaulted tunnel network.
 * Uses dirty-rectangle vertex & normal updates so carving trenches and rolling
 * dozens of snowballs stays smoothly at 60 FPS.
 */
export class Terrain3D {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly geo: THREE.BufferGeometry;
  readonly baseY: Float32Array;
  readonly snow: Float32Array;
  readonly compaction: Float32Array;
  readonly tunnels: Tunnel[] = [];

  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private normAttr: THREE.BufferAttribute;
  private textures: ProceduralTextures;

  private dirty = false;
  private dMinX = GRID;
  private dMaxX = 0;
  private dMinZ = GRID;
  private dMaxZ = 0;

  private tunnelGroup = new THREE.Group();
  xrayAll = false;

  constructor(textures: ProceduralTextures, private symmetric = false) {
    this.textures = textures;
    const count = VERTS * VERTS;
    this.baseY = new Float32Array(count);
    this.snow = new Float32Array(count);
    this.compaction = new Float32Array(count);

    // Build PlaneGeometry rotated flat on XZ
    this.geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, GRID, GRID);
    this.geo.rotateX(-Math.PI / 2);

    this.posAttr = this.geo.getAttribute("position") as THREE.BufferAttribute;
    this.normAttr = this.geo.getAttribute("normal") as THREE.BufferAttribute;
    const colors = new Float32Array(count * 3);
    this.colAttr = new THREE.BufferAttribute(colors, 3);
    this.geo.setAttribute("color", this.colAttr);

    this.initHeights();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
      bumpMap: textures.snowBump,
      bumpScale: 0.14,
      roughnessMap: textures.snowRoughness,
    });

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.group.add(this.mesh);
    this.group.add(this.tunnelGroup);
  }

  private idx(ix: number, iz: number): number {
    return iz * VERTS + ix;
  }

  private initHeights(): void {
    for (let iz = 0; iz < VERTS; iz++) {
      for (let ix = 0; ix < VERTS; ix++) {
        const i = this.idx(ix, iz);
        const x = ix * CELL - TERRAIN_SIZE * 0.5;
        const z = iz * CELL - TERRAIN_SIZE * 0.5;
        const edgeDist = Math.max(Math.abs(x), Math.abs(z));
        const rim = edgeDist > PLAY_HALF ? Math.pow((edgeDist - PLAY_HALF) / 6.5, 1.75) * 2.4 : 0;

        // Gentle alpine clearing undulations
        const hill =
          Math.sin((this.symmetric ? Math.abs(x) : x) * 0.09 + 0.5) * Math.cos((this.symmetric ? Math.abs(z) : z) * 0.085 - 0.3) * 0.42 +
          fbm1(this.symmetric ? Math.abs(x * 0.06 + z * 0.05) : x * 0.06 + z * 0.05, 17, 3) * 0.35;

        this.baseY[i] = -1.65 + hill * 0.5 + rim * 0.7;
        // Thick 1.75m snowpack ready to dig deep trenches & tunnels
        this.snow[i] = clamp(1.75 + hill * 0.45 + rim * 0.5, 1.0, 5.2);
        this.compaction[i] = 0;
      }
    }
    this.markDirty(0, GRID, 0, GRID);
    this.flush();
  }

  reset(): void {
    for (const t of this.tunnels) {
      this.disposeTunnelMeshes(t);
    }
    this.tunnels.length = 0;
    this.initHeights();
  }

  private markDirty(x0: number, x1: number, z0: number, z1: number): void {
    this.dirty = true;
    this.dMinX = Math.min(this.dMinX, clamp(Math.floor(x0), 0, GRID));
    this.dMaxX = Math.max(this.dMaxX, clamp(Math.ceil(x1), 0, GRID));
    this.dMinZ = Math.min(this.dMinZ, clamp(Math.floor(z0), 0, GRID));
    this.dMaxZ = Math.max(this.dMaxZ, clamp(Math.ceil(z1), 0, GRID));
  }

  private worldToGrid(wx: number, wz: number): [number, number] {
    return [(wx + TERRAIN_SIZE * 0.5) / CELL, (wz + TERRAIN_SIZE * 0.5) / CELL];
  }

  /** Raw heightmap elevation (without tunnel roof override). */
  heightAt(wx: number, wz: number): number {
    const gx = clamp((wx + TERRAIN_SIZE * 0.5) / CELL, 0, GRID - 0.001);
    const gz = clamp((wz + TERRAIN_SIZE * 0.5) / CELL, 0, GRID - 0.001);
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const x1 = Math.min(GRID, x0 + 1);
    const z1 = Math.min(GRID, z0 + 1);
    const fx = gx - x0;
    const fz = gz - z0;

    const i00 = this.idx(x0, z0);
    const i10 = this.idx(x1, z0);
    const i01 = this.idx(x0, z1);
    const i11 = this.idx(x1, z1);

    const h00 = this.baseY[i00] + this.snow[i00];
    const h10 = this.baseY[i10] + this.snow[i10];
    const h01 = this.baseY[i01] + this.snow[i01];
    const h11 = this.baseY[i11] + this.snow[i11];

    const hx0 = h00 + (h10 - h00) * fx;
    const hx1 = h01 + (h11 - h01) * fx;
    return hx0 + (hx1 - hx0) * fz;
  }

  snowDepthAt(wx: number, wz: number): number {
    const [gx, gz] = this.worldToGrid(wx, wz);
    const ix = clamp(Math.round(gx), 0, GRID);
    const iz = clamp(Math.round(gz), 0, GRID);
    return this.snow[this.idx(ix, iz)];
  }

  /** Surface normal of the snow heightmap at (wx, wz). */
  normalAt(wx: number, wz: number, out = new THREE.Vector3()): THREE.Vector3 {
    const e = CELL * 0.75;
    const hL = this.heightAt(wx - e, wz);
    const hR = this.heightAt(wx + e, wz);
    const hD = this.heightAt(wx, wz - e);
    const hU = this.heightAt(wx, wz + e);
    return out.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  /**
   * Effective walkable height for an entity.
   * When on the surface (`inTunnel = false`), walking over a tunnel roof rides
   * cleanly over the vaulted snow arch. When inside a tunnel (`inTunnel = true`),
   * returns the subterranean tunnel floor!
   */
  surfaceForEntity(wx: number, wz: number, inTunnel: boolean): number {
    const h = this.heightAt(wx, wz);
    if (inTunnel) return h;
    const ts = this.sampleTunnel(wx, wz);
    if (ts && !ts.nearPortal && ts.dist < ts.tunnel.radius * 1.15) {
      const archFrac = Math.sqrt(Math.max(0, 1 - Math.pow(ts.dist / (ts.tunnel.radius * 1.25), 2)));
      const roofY = ts.tunnel.floorY + 0.6 + archFrac * (ts.tunnel.radius * 1.38);
      return Math.max(h, roofY);
    }
    return h;
  }

  /**
   * Carves snow out of the heightmap and optionally pushes displaced snow up
   * into realistic snowbanks around the rim! Returns approximate volume carved.
   */
  carve(wx: number, wz: number, radius: number, depth: number, pushRim = true, compact = 0.35): number {
    const [cx, cz] = this.worldToGrid(wx, wz);
    const outerR = pushRim ? radius * 1.65 : radius;
    const rCells = Math.ceil(outerR / CELL) + 1;
    const x0 = clamp(Math.floor(cx - rCells), 1, GRID - 1);
    const x1 = clamp(Math.ceil(cx + rCells), 1, GRID - 1);
    const z0 = clamp(Math.floor(cz - rCells), 1, GRID - 1);
    const z1 = clamp(Math.ceil(cz + rCells), 1, GRID - 1);

    let removed = 0;
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const px = ix * CELL - TERRAIN_SIZE * 0.5;
        const pz = iz * CELL - TERRAIN_SIZE * 0.5;
        const d = Math.hypot(px - wx, pz - wz);
        const i = this.idx(ix, iz);
        if (d < radius) {
          const t = 1 - d / radius;
          const w = t * t * (3 - 2 * t);
          const before = this.snow[i];
          const next = Math.max(0.02, before - depth * w);
          this.snow[i] = next;
          this.compaction[i] = Math.min(1, this.compaction[i] + compact * w);
          removed += (before - next) * CELL * CELL;
        } else if (pushRim && d < outerR) {
          const rt = (d - radius) / (outerR - radius);
          const rimW = Math.sin(rt * Math.PI);
          this.snow[i] = Math.min(5.2, this.snow[i] + depth * 0.24 * rimW);
        }
      }
    }
    this.markDirty(x0 - 1, x1 + 1, z0 - 1, z1 + 1);
    return removed;
  }

  /** Piles snow up (snowfall, landed debris, or mound sculpting). */
  deposit(wx: number, wz: number, radius: number, amount: number): void {
    const [cx, cz] = this.worldToGrid(wx, wz);
    const rCells = Math.ceil(radius / CELL) + 1;
    const x0 = clamp(Math.floor(cx - rCells), 1, GRID - 1);
    const x1 = clamp(Math.ceil(cx + rCells), 1, GRID - 1);
    const z0 = clamp(Math.floor(cz - rCells), 1, GRID - 1);
    const z1 = clamp(Math.ceil(cz + rCells), 1, GRID - 1);

    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const px = ix * CELL - TERRAIN_SIZE * 0.5;
        const pz = iz * CELL - TERRAIN_SIZE * 0.5;
        const d = Math.hypot(px - wx, pz - wz);
        if (d >= radius) continue;
        const t = 1 - d / radius;
        const w = t * t * (3 - 2 * t);
        const i = this.idx(ix, iz);
        this.snow[i] = Math.min(5.2, this.snow[i] + amount * w);
        this.compaction[i] = Math.max(0, this.compaction[i] - amount * 0.5 * w);
      }
    }
    this.markDirty(x0 - 1, x1 + 1, z0 - 1, z1 + 1);
  }

  /** Stamps a character footprint or subtle track into the snow. */
  stampTrack(wx: number, wz: number, radius: number, depth = 0.08): void {
    this.carve(wx, wz, radius, depth, false, 0.55);
  }

  /** Slowly accumulates fresh snow near the player during snowfall (keeps dirty rects small). */
  snowfallTick(amount: number, centerX = 0, centerZ = 0, radius = 9): void {
    for (let k = 0; k < 4; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * radius;
      const wx = centerX + Math.cos(a) * d;
      const wz = centerZ + Math.sin(a) * d;
      const ix = clamp(Math.floor((wx + TERRAIN_SIZE * 0.5) / CELL), 2, GRID - 2);
      const iz = clamp(Math.floor((wz + TERRAIN_SIZE * 0.5) / CELL), 2, GRID - 2);
      const i = this.idx(ix, iz);
      if (this.snow[i] < 2.2) {
        this.snow[i] += amount;
        this.compaction[i] = Math.max(0, this.compaction[i] - amount * 0.35);
        this.markDirty(ix - 1, ix + 1, iz - 1, iz + 1);
      }
    }
  }

  /** Flushes dirty heightmap vertices, vertex colors, and local normals to the GPU. */
  flush(): void {
    if (!this.dirty) return;
    const x0 = Math.max(0, this.dMinX);
    const x1 = Math.min(GRID, this.dMaxX);
    const z0 = Math.max(0, this.dMinZ);
    const z1 = Math.min(GRID, this.dMaxZ);

    const pos = this.posAttr.array as Float32Array;
    const col = this.colAttr.array as Float32Array;
    const norm = this.normAttr.array as Float32Array;

    // 1. Update vertex Y positions
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const i = this.idx(ix, iz);
        pos[i * 3 + 1] = this.baseY[i] + this.snow[i];
      }
    }

    // 2. Recompute normals & rich glacial-blue/silver vertex colors in dirty region + 1 border
    const nx0 = Math.max(1, x0 - 1);
    const nx1 = Math.min(GRID - 1, x1 + 1);
    const nz0 = Math.max(1, z0 - 1);
    const nz1 = Math.min(GRID - 1, z1 + 1);

    for (let iz = nz0; iz <= nz1; iz++) {
      for (let ix = nx0; ix <= nx1; ix++) {
        const i = this.idx(ix, iz);
        const hL = pos[this.idx(ix - 1, iz) * 3 + 1];
        const hR = pos[this.idx(ix + 1, iz) * 3 + 1];
        const hD = pos[this.idx(ix, iz - 1) * 3 + 1];
        const hU = pos[this.idx(ix, iz + 1) * 3 + 1];
        const hC = pos[i * 3 + 1];

        let nx = hL - hR;
        let ny = 2 * CELL;
        let nz = hD - hU;
        const inv = 1 / Math.hypot(nx, ny, nz);
        nx *= inv;
        ny *= inv;
        nz *= inv;
        norm[i * 3] = nx;
        norm[i * 3 + 1] = ny;
        norm[i * 3 + 2] = nz;

        // Curvature / ambient occlusion: pits & trenches get deep glacial blue shade
        const avg = (hL + hR + hD + hU) * 0.25;
        const cav = clamp((hC - avg) * 1.9, -0.55, 0.35);
        const d = this.snow[i];
        const comp = this.compaction[i];

        // Exposed glacial ice floor when snow is dug nearly all the way down
        const iceMix = clamp(1 - d / 0.38, 0, 1);

        // Fresh snow base RGB (cool crisp moonlight silver-white)
        let r = 0.85 + cav * 0.26 - comp * 0.16;
        let g = 0.91 + cav * 0.20 - comp * 0.11;
        let b = 0.98 + cav * 0.10 - comp * 0.03;

        // Blend toward translucent glacial ice blue at trench / tunnel floor
        if (iceMix > 0.001) {
          r = r * (1 - iceMix) + 0.32 * iceMix;
          g = g * (1 - iceMix) + 0.54 * iceMix;
          b = b * (1 - iceMix) + 0.78 * iceMix;
        }

        // Deep snow ridges glow extra bright
        const ridgeBoost = clamp((d - 1.9) * 0.06, 0, 0.12);
        col[i * 3] = clamp(r + ridgeBoost, 0.18, 1.0);
        col[i * 3 + 1] = clamp(g + ridgeBoost, 0.28, 1.0);
        col[i * 3 + 2] = clamp(b + ridgeBoost, 0.42, 1.0);
      }
    }

    // Upload only the dirty rows to the GPU (instead of the whole 16k-vertex mesh)
    this.posAttr.clearUpdateRanges();
    for (let iz = z0; iz <= z1; iz++) {
      this.posAttr.addUpdateRange((iz * VERTS + x0) * 3, (x1 - x0 + 1) * 3);
    }
    this.colAttr.clearUpdateRanges();
    this.normAttr.clearUpdateRanges();
    for (let iz = nz0; iz <= nz1; iz++) {
      const start = (iz * VERTS + nx0) * 3;
      const count = (nx1 - nx0 + 1) * 3;
      this.colAttr.addUpdateRange(start, count);
      this.normAttr.addUpdateRange(start, count);
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.normAttr.needsUpdate = true;
    this.dirty = false;
    this.dMinX = GRID;
    this.dMaxX = 0;
    this.dMinZ = GRID;
    this.dMaxZ = 0;
  }

  /* ================================================================== */
  /* 3D UNDERGROUND TUNNELS                                             */
  /* ================================================================== */

  /**
   * Carves a true 3D underground tunnel along `rawPts` with a vaulted snow roof,
   * glowing ice-crystal interior, and sculpted archway portals at both ends!
   */
  createTunnel(rawPts: Array<[number, number]>, radius = 1.65, id?: string): Tunnel | null {
    if (rawPts.length < 2) return null;
    // Simplify & resample path evenly every ~1.2m
    const pts = resamplePath(rawPts, 1.25);
    if (pts.length < 3) return null;

    const tid = id ?? "t" + shortId(5);
    if (this.tunnels.some((t) => t.id === tid)) return null;

    // 1. Carve the subterranean passage floor cleanly into the snow heightmap
    let sumFloor = 0;
    for (let i = 0; i < pts.length; i++) {
      const [px, pz] = pts[i];
      const endTaper = i === 0 || i === pts.length - 1 ? 0.85 : 1.0;
      this.carve(px, pz, radius * 1.15 * endTaper, 1.85, true, 0.75);
      sumFloor += this.heightAt(px, pz);
    }
    this.flush();
    const floorY = sumFloor / pts.length;

    // 2. Build the sculpted 3D vaulted snow roof curving cleanly over the tunnel
    //    (skipping the first & last 0.65m so portals are open!)
    const roofGeo = this.buildVaultGeometry(pts, radius, floorY);
    const roofMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#dcecff"),
      roughness: 0.74,
      metalness: 0.05,
      bumpMap: this.textures.snowBump,
      bumpScale: 0.16,
      roughnessMap: this.textures.snowRoughness,
      transparent: true,
      opacity: 1.0,
      side: THREE.DoubleSide,
    });
    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    this.tunnelGroup.add(roofMesh);

    // 3. Sculpt icy archway portals & cozy warm interior tunnel lanterns
    const archGroup = new THREE.Group();
    const lights: THREE.PointLight[] = [];

    const iceMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#8fd0ff"),
      emissive: new THREE.Color("#1f5a8c"),
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.1,
      transparent: true,
      opacity: 0.86,
    });

    const addPortal = (pIdx: number, dirSign: number) => {
      const [px, pz] = pts[pIdx];
      const [nx, nz] = pts[pIdx + dirSign];
      const yaw = Math.atan2(nx - px, nz - pz);
      const portal = new THREE.Group();
      portal.position.set(px, floorY, pz);
      portal.rotation.y = yaw;

      // Sculpted glacial arch ring
      const torusGeo = new THREE.TorusGeometry(radius * 0.96, 0.28, 10, 18, Math.PI);
      const arch = new THREE.Mesh(torusGeo, iceMat);
      arch.position.y = 0.2;
      arch.castShadow = true;
      arch.receiveShadow = true;
      portal.add(arch);

      // Warm hanging lantern orb inside the arch crown
      const orbGeo = new THREE.SphereGeometry(0.18, 10, 8);
      const orbMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
      const orb = new THREE.Mesh(orbGeo, orbMat);
      orb.position.set(0, radius * 0.92, 0.22);
      portal.add(orb);

      const haloMat = new THREE.SpriteMaterial({
        map: this.textures.glowSprite,
        color: 0xffb866,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.copy(orb.position);
      halo.scale.set(1.6, 1.6, 1);
      portal.add(halo);

      archGroup.add(portal);
    };

    addPortal(0, 1);
    addPortal(pts.length - 1, -1);

    // Subtle glowing glacial floor crystals along the underground passage so X-ray view pops
    const crystalGeo = new THREE.OctahedronGeometry(0.16, 0);
    const crystalMat = new THREE.MeshBasicMaterial({ color: 0x8be2ff });
    for (let i = 1; i < pts.length - 1; i += 2) {
      const [cx, cz] = pts[i];
      const cry = new THREE.Mesh(crystalGeo, crystalMat);
      cry.position.set(cx, floorY + 0.14, cz);
      archGroup.add(cry);
    }

    // Interior warm lantern point light at midpoint (capped to keep perf high)
    if (this.tunnels.length < 6) {
      const mid = pts[Math.floor(pts.length / 2)];
      const light = new THREE.PointLight(0xffb56b, 4.2, 11, 1.65);
      light.position.set(mid[0], floorY + radius * 0.78, mid[1]);
      archGroup.add(light);
      lights.push(light);
    }

    this.tunnelGroup.add(archGroup);

    // Precompute segment lengths & bounds once so per-frame tunnel queries never allocate
    const segLens: number[] = [];
    let totalLen = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [px, pz] = pts[i];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
      if (i > 0) {
        const l = Math.hypot(px - pts[i - 1][0], pz - pts[i - 1][1]);
        segLens.push(l);
        totalLen += l;
      }
    }

    const tunnel: Tunnel = {
      id: tid,
      pts,
      radius,
      floorY,
      roofMesh,
      roofMat,
      archGroup,
      lights,
      opacity: 1,
      targetOpacity: 1,
      hp: 100,
      alive: true,
      segLens,
      totalLen,
      minX,
      maxX,
      minZ,
      maxZ,
    };
    this.tunnels.push(tunnel);
    return tunnel;
  }

  private buildVaultGeometry(
    pts: Array<[number, number]>,
    radius: number,
    floorY: number
  ): THREE.BufferGeometry {
    const segs = pts.length - 1;
    const archSteps = 12;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const ringVerts = archSteps + 1;
    let distAcc = 0;

    for (let i = 0; i <= segs; i++) {
      const [px, pz] = pts[i];
      if (i > 0) distAcc += Math.hypot(px - pts[i - 1][0], pz - pts[i - 1][1]);

      // Tangent direction
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(segs, i + 1)];
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      // Right normal on XZ
      const rx = tz;
      const rz = -tx;

      // Slight organic taper at very ends so roof merges softly with portals
      const endFlare = i === 0 || i === segs ? 0.94 : 1.0;
      const halfW = radius * 1.24 * endFlare;
      const archH = radius * 1.28 * endFlare;

      for (let j = 0; j <= archSteps; j++) {
        const u = j / archSteps; // 0..1 across arch
        const theta = u * Math.PI; // 0 (right) -> PI (left)
        const side = Math.cos(theta) * halfW;
        const lift = Math.sin(theta) * archH;

        const wx = px + rx * side;
        const wz = pz + rz * side;
        const skirtGround = this.heightAt(wx, wz);
        // Skirt edges sit cleanly tucked into the surrounding snowbank
        const skirtBlend = Math.pow(Math.abs(Math.cos(theta)), 3);
        const organicBump = Math.sin(distAcc * 0.8 + theta * 2.3) * 0.08 * Math.sin(theta);
        const wy =
          (floorY + 0.35 + lift + organicBump) * (1 - skirtBlend) +
          (skirtGround - 0.08) * skirtBlend;

        positions.push(wx, wy, wz);
        const nx = rx * Math.cos(theta);
        const ny = Math.sin(theta) + 0.15;
        const nz = rz * Math.cos(theta);
        const nLen = Math.hypot(nx, ny, nz) || 1;
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(u * 2, distAcc * 0.35);
      }
    }

    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < archSteps; j++) {
        const a = i * ringVerts + j;
        const b = (i + 1) * ringVerts + j;
        const c = (i + 1) * ringVerts + (j + 1);
        const d = i * ringVerts + (j + 1);
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /** Finds the closest tunnel segment to `(wx, wz)`, or null if none nearby. Allocation-free. */
  sampleTunnel(wx: number, wz: number, out: TunnelSample = _sampleScratch): TunnelSample | null {
    let found = false;
    let bestDist2 = Infinity;
    const tunnels = this.tunnels;
    for (let ti = 0; ti < tunnels.length; ti++) {
      const tun = tunnels[ti];
      if (!tun.alive) continue;
      const margin = tun.radius * 1.45;
      if (
        wx < tun.minX - margin ||
        wx > tun.maxX + margin ||
        wz < tun.minZ - margin ||
        wz > tun.maxZ + margin
      ) {
        continue;
      }
      const pts = tun.pts;
      const segLens = tun.segLens;
      let acc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0];
        const az = pts[i][1];
        const bx = pts[i + 1][0];
        const bz = pts[i + 1][1];
        const dx = bx - ax;
        const dz = bz - az;
        const l2 = dx * dx + dz * dz || 1e-6;
        let t = ((wx - ax) * dx + (wz - az) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = ax + dx * t;
        const cz = az + dz * t;
        const ex = wx - cx;
        const ez = wz - cz;
        const dist2 = ex * ex + ez * ez;
        if (dist2 < margin * margin && dist2 < bestDist2) {
          bestDist2 = dist2;
          const dist = Math.sqrt(dist2);
          const along = acc + segLens[i] * t;
          const invL = 1 / Math.sqrt(l2);
          out.tunnel = tun;
          out.dist = dist;
          out.along = along;
          out.totalLen = tun.totalLen;
          out.nearPortal = along < 1.95 || along > tun.totalLen - 1.95;
          out.cx = cx;
          out.cz = cz;
          out.tx = dx * invL;
          out.tz = dz * invL;
          found = true;
        }
        acc += segLens[i];
      }
    }
    return found ? out : null;
  }

  /** Smoothly fades tunnel roofs translucent when player is inside or X-ray is active. */
  updateTunnelCutaways(dt: number, focusX: number, focusZ: number, playerInTunnel: boolean, hoverX?: number, hoverZ?: number): void {
    const hoverSample =
      hoverX !== undefined && hoverZ !== undefined ? this.sampleTunnel(hoverX, hoverZ, _cutHover) : null;
    const playerSample = this.sampleTunnel(focusX, focusZ, _cutPlayer);

    for (const tun of this.tunnels) {
      if (!tun.alive) continue;
      const shouldFade =
        this.xrayAll ||
        (playerInTunnel && playerSample?.tunnel === tun) ||
        (hoverSample?.tunnel === tun && hoverSample.dist < tun.radius * 1.15);

      tun.targetOpacity = shouldFade ? 0.24 : 1.0;
      tun.opacity = damp(tun.opacity, tun.targetOpacity, 10, dt);
      tun.roofMat.opacity = tun.opacity;
      tun.roofMat.depthWrite = tun.opacity > 0.85;
      tun.roofMesh.castShadow = tun.opacity > 0.65;
      // Subtle cool crystal tint while in cutaway view
      if (tun.opacity < 0.7) {
        tun.roofMat.emissive.setHex(0x285680);
        tun.roofMat.emissiveIntensity = (1 - tun.opacity) * 0.45;
      } else {
        tun.roofMat.emissiveIntensity = 0;
      }
    }
  }

  /** Collapses a tunnel roof into an open trench and returns roof points for debris bursts. */
  collapseTunnel(id: string): Array<[number, number, number]> {
    const idx = this.tunnels.findIndex((t) => t.id === id);
    if (idx < 0) return [];
    const tun = this.tunnels[idx];
    tun.alive = false;
    const burstPts: Array<[number, number, number]> = tun.pts.map(([x, z]) => [
      x,
      tun.floorY + tun.radius * 0.9,
      z,
    ]);
    // Deposit crumbled snow lightly along the sides
    for (const [x, z] of tun.pts) {
      this.deposit(x + (Math.random() - 0.5) * 1.8, z + (Math.random() - 0.5) * 1.8, 1.4, 0.25);
    }
    this.disposeTunnelMeshes(tun);
    this.tunnels.splice(idx, 1);
    return burstPts;
  }

  private disposeTunnelMeshes(tun: Tunnel): void {
    this.tunnelGroup.remove(tun.roofMesh);
    this.tunnelGroup.remove(tun.archGroup);
    tun.roofMesh.geometry.dispose();
    tun.roofMat.dispose();
  }

  serializeTunnels(): TunnelWire[] {
    return this.tunnels
      .filter((t) => t.alive)
      .map((t) => ({
        id: t.id,
        pts: t.pts.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]),
        radius: t.radius,
      }));
  }
}

function resamplePath(raw: Array<[number, number]>, step: number): Array<[number, number]> {
  const out: Array<[number, number]> = [raw[0]];
  let carry = 0;
  for (let i = 1; i < raw.length; i++) {
    let [ax, az] = raw[i - 1];
    const [bx, bz] = raw[i];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    let d = step - carry;
    while (d <= len) {
      const f = d / len;
      out.push([ax + dx * f, az + dz * f]);
      d += step;
    }
    carry = len - (d - step);
  }
  const last = raw[raw.length - 1];
  const prev = out[out.length - 1];
  if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) > 0.35) out.push(last);
  return out;
}
