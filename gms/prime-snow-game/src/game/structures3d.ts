import * as THREE from "three";
import type { BuildKind, StructureWire } from "./protocol";
import type { ProceduralTextures } from "./textures3d";
import type { Terrain3D } from "./terrain3d";
import { clamp, rnd, shortId } from "./util";

const MAX_SNOW_BRICKS = 1400;
const MAX_ICE_BRICKS = 500;

export interface Block {
  id: number;
  structureId: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  sx: number;
  sy: number;
  sz: number;
  isIce: boolean;
  walkable: boolean;
  layer: number;
  hp: number;
  alive: boolean;
}

export interface Snowman3D {
  id: string;
  x: number;
  z: number;
  baseY: number;
  radii: [number, number, number];
  group: THREE.Group;
  wobble: number;
  wobbleDirX: number;
  wobbleDirZ: number;
  hp: number;
  alive: boolean;
}

export interface LanternProp {
  id: string;
  structureId: string;
  x: number;
  y: number;
  z: number;
  group: THREE.Group;
  light: THREE.PointLight | null;
  halo: THREE.Sprite;
  phase: number;
  alive: boolean;
}

export interface Structure {
  id: string;
  kind: BuildKind;
  x: number;
  z: number;
  rot: number;
  by: string;
  alive: boolean;
}

export interface DebrisSpawn {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  color: number;
  isIce?: boolean;
}

export const BUILD_META: Record<BuildKind, { label: string; short: string; snowCost: number }> = {
  wall: { label: "Снежная стена", short: "Стена", snowCost: 0.25 },
  igloo: { label: "Иглу с очагом", short: "Иглу", snowCost: 0.45 },
  tower: { label: "Башня", short: "Башня", snowCost: 0.5 },
  snowman: { label: "Снеговик", short: "Снеговик", snowCost: 0.3 },
  bridge: { label: "Ледяной мост", short: "Мост", snowCost: 0.2 },
  lantern: { label: "Тёплый фонарь", short: "Фонарь", snowCost: 0.08 },
};

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export class Structures3D {
  readonly group = new THREE.Group();
  readonly structures: Structure[] = [];
  readonly blocks: Block[] = [];
  readonly snowmen: Snowman3D[] = [];
  readonly lanterns: LanternProp[] = [];

  private snowMesh: THREE.InstancedMesh;
  private iceMesh: THREE.InstancedMesh;
  private propsGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();
  private ghostKind: BuildKind | null = null;
  private textures: ProceduralTextures;
  private blockSeq = 0;
  private dirty = false;
  // Static arena blocks are indexed once per layout, with a margin covering
  // the largest moving sphere. The editable sandbox keeps its dynamic list.
  private cells = new Map<number, Block[]>();
  private noBlocks: Block[] = [];

  private nearby(x: number, z: number): Block[] {
    if (!this.arena) return this.blocks;
    return this.cells.get(Math.floor(x / 8) * 128 + Math.floor(z / 8)) ?? this.noBlocks;
  }

  constructor(textures: ProceduralTextures, private arena = false) {
    this.textures = textures;

    // Instanced snow brick mesh (1 draw call for up to 1400 bricks!)
    const brickGeo = new THREE.BoxGeometry(1, 1, 1);
    const snowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#e8f2fc"),
      roughness: 0.78,
      metalness: 0.03,
      bumpMap: textures.snowBump,
      bumpScale: 0.08,
      roughnessMap: textures.snowRoughness,
    });
    this.snowMesh = new THREE.InstancedMesh(brickGeo, snowMat, MAX_SNOW_BRICKS);
    this.snowMesh.castShadow = true;
    this.snowMesh.receiveShadow = true;
    this.snowMesh.setColorAt(0, _color.setHex(0xeaf4ff));
    this.snowMesh.count = 0;
    this.snowMesh.frustumCulled = false;

    // Instanced glacial ice brick mesh (1 draw call for up to 500 ice blocks!)
    const iceMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#9fd8ff"),
      emissive: new THREE.Color("#1a4d78"),
      emissiveIntensity: 0.28,
      roughness: 0.18,
      metalness: 0.12,
      transparent: true,
      opacity: 0.84,
    });
    this.iceMesh = new THREE.InstancedMesh(brickGeo, iceMat, MAX_ICE_BRICKS);
    this.iceMesh.castShadow = true;
    this.iceMesh.receiveShadow = true;
    this.iceMesh.count = 0;
    this.iceMesh.frustumCulled = false;

    this.group.add(this.snowMesh);
    this.group.add(this.iceMesh);
    this.group.add(this.propsGroup);
    this.ghostGroup.visible = false;
    this.group.add(this.ghostGroup);
  }

  private addBlock(
    structureId: string,
    x: number,
    y: number,
    z: number,
    rotY: number,
    sx: number,
    sy: number,
    sz: number,
    layer: number,
    isIce = false,
    walkable = false,
    hp = 45
  ): void {
    this.blocks.push({
      id: ++this.blockSeq,
      structureId,
      x,
      y,
      z,
      rotY,
      sx,
      sy,
      sz,
      isIce,
      walkable,
      layer,
      hp,
      alive: true,
    });
    if (this.arena) {
      const block = this.blocks[this.blocks.length - 1];
      const margin = Math.hypot(sx, sz) * 0.56 + 1.4;
      for (let i = Math.floor((x-margin)/8); i <= Math.floor((x+margin)/8); i++) {
        for (let j = Math.floor((z-margin)/8); j <= Math.floor((z+margin)/8); j++) {
          const key = i * 128 + j;
          const cell = this.cells.get(key);
          if (cell) cell.push(block);
          else this.cells.set(key, [block]);
        }
      }
    }
    this.dirty = true;
  }

  /** Builds a destructible 3D structure snapped to the snow terrain. */
  build(
    kind: BuildKind,
    wx: number,
    wz: number,
    rot: number,
    terrain: Terrain3D,
    by: string,
    id?: string
  ): Structure | null {
    const sid = id ?? "st" + shortId(5);
    if (this.structures.some((s) => s.id === sid)) return null;

    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const toWorld = (lx: number, lz: number): [number, number] => [
      wx + lx * cos + lz * sin,
      wz - lx * sin + lz * cos,
    ];

    // Gently pack snow under the structure footprint
    const baseY = terrain.heightAt(wx, wz);

    if (kind === "wall") {
      // Fortified curved-feel battlement snow wall: 5 bricks wide × 3 rows + 3 crenellations
      const cols = 5;
      const bw = 0.96;
      const bh = 0.62;
      const bd = 0.72;
      for (let row = 0; row < 3; row++) {
        const stagger = (row % 2) * 0.25;
        for (let c = 0; c < cols; c++) {
          const lx = (c - (cols - 1) / 2) * (bw + 0.04) + stagger - (row % 2 ? 0.12 : 0);
          const lz = Math.cos((c / (cols - 1) - 0.5) * 1.4) * 0.35 - 0.2;
          const [bx, bz] = toWorld(lx, lz);
          const gy = terrain.heightAt(bx, bz);
          this.addBlock(
            sid,
            bx,
            gy + row * bh + bh * 0.45,
            bz,
            rot,
            bw,
            bh,
            bd,
            row,
            row === 2 && (c === 0 || c === cols - 1),
            false,
            52
          );
        }
      }
      // Battlement merlons on top
      for (const lx of [-1.8, 0, 1.8]) {
        const [bx, bz] = toWorld(lx, 0.08);
        const gy = terrain.heightAt(bx, bz);
        this.addBlock(sid, bx, gy + 3 * bh + 0.25, bz, rot, 0.85, 0.48, 0.68, 3, false, false, 36);
      }
    } else if (kind === "igloo") {
      // Classic layered snow-block dome with open south doorway & warm hearth inside
      const rings: Array<{ r: number; y: number; n: number; bw: number; bh: number; doorGap: number }> = [
        { r: 2.35, y: 0.32, n: 12, bw: 1.18, bh: 0.64, doorGap: 0.58 },
        { r: 2.15, y: 0.94, n: 11, bw: 1.14, bh: 0.62, doorGap: 0.48 },
        { r: 1.72, y: 1.52, n: 9, bw: 1.12, bh: 0.58, doorGap: 0.24 },
        { r: 1.1, y: 2.02, n: 6, bw: 1.05, bh: 0.52, doorGap: 0 },
      ];
      rings.forEach((ring, layer) => {
        for (let i = 0; i < ring.n; i++) {
          const ang = (i / ring.n) * Math.PI * 2;
          // Leave open doorway toward +Z (ang ≈ 0)
          const diff = Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang)));
          if (ring.doorGap > 0 && diff < ring.doorGap) continue;
          const lx = Math.sin(ang) * ring.r;
          const lz = Math.cos(ang) * ring.r;
          const [bx, bz] = toWorld(lx, lz);
          this.addBlock(
            sid,
            bx,
            baseY + ring.y,
            bz,
            rot + ang,
            ring.bw,
            ring.bh,
            0.66,
            layer,
            layer === 3 && i % 2 === 0,
            false,
            50
          );
        }
      });
      // Keystone glacial skylight on crown
      this.addBlock(sid, wx, baseY + 2.38, wz, rot, 1.15, 0.42, 1.15, 4, true, false, 40);
      // Entrance tunnel cheeks
      for (const side of [-0.95, 0.95]) {
        const [bx, bz] = toWorld(side, 2.75);
        this.addBlock(sid, bx, baseY + 0.45, bz, rot + Math.PI / 2, 1.05, 0.9, 0.52, 0, false, false, 46);
      }
      const [archX, archZ] = toWorld(0, 2.75);
      this.addBlock(sid, archX, baseY + 1.12, archZ, rot, 2.2, 0.48, 0.98, 1, true, false, 40);
      // Warm hearth light inside igloo
      this.addLanternProp(sid, wx, baseY + 0.55, wz, true);
    } else if (kind === "tower") {
      // 4-tier snow watchtower with ice trim & golden beacon lantern on top
      const size = 1.45;
      const bh = 0.72;
      for (let tier = 0; tier < 4; tier++) {
        const shrink = 1 - tier * 0.05;
        const r = size * shrink;
        const y = baseY + tier * bh + bh * 0.48;
        const pts: Array<[number, number, number]> = [
          [-r, 0, Math.PI / 2],
          [r, 0, Math.PI / 2],
          [0, -r, 0],
          [0, r, 0],
        ];
        for (const [lx, lz, aOff] of pts) {
          // Leave doorway at base facing +Z
          if (tier === 0 && lz > 0.5) continue;
          const [bx, bz] = toWorld(lx, lz);
          this.addBlock(
            sid,
            bx,
            y,
            bz,
            rot + aOff,
            r * 1.9,
            bh,
            0.66,
            tier,
            tier === 3,
            false,
            58
          );
        }
      }
      // Crown platform + crenellations + beacon lantern
      const topY = baseY + 4 * bh + 0.16;
      this.addBlock(sid, wx, topY, wz, rot, 2.9, 0.34, 2.9, 4, true, true, 65);
      for (const [cx, cz] of [
        [-1.15, -1.15],
        [1.15, -1.15],
        [-1.15, 1.15],
        [1.15, 1.15],
      ]) {
        const [bx, bz] = toWorld(cx, cz);
        this.addBlock(sid, bx, topY + 0.42, bz, rot, 0.62, 0.55, 0.62, 5, false, false, 36);
      }
      this.addLanternProp(sid, wx, topY + 0.25, wz, false);
    } else if (kind === "bridge") {
      // Walkable arched glacial-ice bridge spanning ~7.2m across trenches!
      const steps = 9;
      const span = 6.8;
      for (let i = 0; i < steps; i++) {
        const u = i / (steps - 1); // 0..1
        const lz = (u - 0.5) * span;
        const lift = Math.sin(u * Math.PI) * 1.35;
        const [bx, bz] = toWorld(0, lz);
        this.addBlock(
          sid,
          bx,
          baseY + 0.12 + lift,
          bz,
          rot,
          2.6,
          0.36,
          0.95,
          0,
          true,
          true,
          70
        );
        // Side ice balusters on outer steps
        if (i % 2 === 1) {
          for (const side of [-1.22, 1.22]) {
            const [px, pz] = toWorld(side, lz);
            this.addBlock(sid, px, baseY + 0.56 + lift, pz, rot, 0.28, 0.58, 0.28, 1, true, false, 32);
          }
        }
      }
    } else if (kind === "lantern") {
      this.addLanternProp(sid, wx, baseY, wz, false);
    } else if (kind === "snowman") {
      this.addSnowman(sid, wx, wz, rot, terrain);
    }

    const st: Structure = { id: sid, kind, x: wx, z: wz, rot, by, alive: true };
    this.structures.push(st);
    this.dirty = true;
    return st;
  }

  private addLanternProp(
    structureId: string,
    x: number,
    y: number,
    z: number,
    hearthOnly: boolean
  ): void {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x4b3526, roughness: 0.9 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1d2633, roughness: 0.5, metalness: 0.6 });
    const glassMat = new THREE.MeshBasicMaterial({ color: 0xffd58e });

    let bulbY = 0.35;
    if (!hearthOnly) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 2.35, 8), woodMat);
      post.position.y = 1.15;
      post.castShadow = true;
      group.add(post);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.65), woodMat);
      arm.position.set(0, 2.2, 0.25);
      arm.castShadow = true;
      group.add(arm);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.24, 6), ironMat);
      cap.position.set(0, 2.08, 0.48);
      group.add(cap);

      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.34, 6), glassMat);
      lamp.position.set(0, 1.84, 0.48);
      group.add(lamp);
      bulbY = 1.84;
    } else {
      // Cozy campfire / glowing snow hearth inside igloo
      const stones = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.1, 6, 10), ironMat);
      stones.rotation.x = Math.PI / 2;
      stones.position.y = 0.08;
      group.add(stones);

      const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), glassMat);
      flame.position.y = 0.28;
      group.add(flame);
    }

    const haloMat = new THREE.SpriteMaterial({
      map: this.textures.glowSprite,
      color: 0xffbe6b,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(0, bulbY, hearthOnly ? 0 : 0.48);
    halo.scale.set(hearthOnly ? 2.1 : 2.5, hearthOnly ? 2.1 : 2.5, 1);
    group.add(halo);

    // Cap active dynamic point lights at 8 for silky 60fps across all GPUs
    let light: THREE.PointLight | null = null;
    const activeLights = this.lanterns.filter((l) => l.alive && l.light).length;
    if (activeLights < (this.arena ? 2 : 8)) {
      light = new THREE.PointLight(0xffb45c, hearthOnly ? 5.5 : 7.5, hearthOnly ? 9 : 13, 1.65);
      light.position.set(0, bulbY + 0.15, hearthOnly ? 0 : 0.48);
      group.add(light);
    }

    this.propsGroup.add(group);
    this.lanterns.push({
      id: "l" + shortId(4),
      structureId,
      x,
      y,
      z,
      group,
      light,
      halo,
      phase: rnd(0, 6.28),
      alive: true,
    });
  }

  private addSnowman(
    id: string,
    x: number,
    z: number,
    rot: number,
    terrain: Terrain3D
  ): void {
    // Scoop snow cleanly from around the snowman base
    terrain.carve(x, z, 1.4, 0.22, false, 0.35);
    const baseY = terrain.heightAt(x, z);
    const r0 = 0.78;
    const r1 = 0.56;
    const r2 = 0.38;

    const group = new THREE.Group();
    group.position.set(x, baseY, z);
    group.rotation.y = rot;

    const snowMat = new THREE.MeshStandardMaterial({
      color: 0xf4f9ff,
      roughness: 0.72,
      metalness: 0.02,
      bumpMap: this.textures.snowBump,
      bumpScale: 0.07,
    });
    const coalMat = new THREE.MeshStandardMaterial({ color: 0x161d28, roughness: 0.85 });
    const carrotMat = new THREE.MeshStandardMaterial({ color: 0xf08530, roughness: 0.55 });
    const scarfMat = new THREE.MeshStandardMaterial({ color: 0xc93b4b, roughness: 0.85 });
    const hatMat = new THREE.MeshStandardMaterial({ color: 0x222c3c, roughness: 0.7 });
    const twigMat = new THREE.MeshStandardMaterial({ color: 0x4b3527, roughness: 0.95 });

    const s0 = new THREE.Mesh(new THREE.SphereGeometry(r0, 18, 14), snowMat);
    s0.position.y = r0 * 0.82;
    s0.castShadow = s0.receiveShadow = true;
    group.add(s0);

    const y1 = r0 * 1.56 + r1 * 0.76;
    const s1 = new THREE.Mesh(new THREE.SphereGeometry(r1, 16, 12), snowMat);
    s1.position.y = y1;
    s1.castShadow = s1.receiveShadow = true;
    group.add(s1);

    // Coal buttons
    for (let i = -1; i <= 1; i++) {
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), coalMat);
      btn.position.set(0, y1 + i * 0.19, r1 * 0.94);
      group.add(btn);
    }

    // Twig arms
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.045, 0.95, 6), twigMat);
      arm.position.set(side * (r1 + 0.32), y1 + 0.14, 0);
      arm.rotation.z = side * -1.05;
      arm.castShadow = true;
      group.add(arm);
    }

    // Cozy knitted scarf
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(r2 * 0.96, 0.085, 8, 16), scarfMat);
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = y1 + r1 * 0.88;
    group.add(scarf);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.44, 0.06), scarfMat);
    tail.position.set(0.24, y1 + r1 * 0.56, r2 * 0.78);
    tail.rotation.z = -0.22;
    group.add(tail);

    const y2 = y1 + r1 * 0.86 + r2 * 0.84;
    const s2 = new THREE.Mesh(new THREE.SphereGeometry(r2, 16, 12), snowMat);
    s2.position.y = y2;
    s2.castShadow = s2.receiveShadow = true;
    group.add(s2);

    // Eyes & carrot nose
    for (const sx of [-0.13, 0.13]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), coalMat);
      eye.position.set(sx, y2 + 0.07, r2 * 0.9);
      group.add(eye);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.36, 8), carrotMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, y2 - 0.02, r2 + 0.14);
    group.add(nose);

    // Bucket / top hat
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.06, 14), hatMat);
    brim.position.y = y2 + r2 * 0.82;
    brim.castShadow = true;
    group.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.36, 14), hatMat);
    crown.position.y = y2 + r2 * 0.82 + 0.2;
    crown.castShadow = true;
    group.add(crown);

    this.propsGroup.add(group);
    this.snowmen.push({
      id,
      x,
      z,
      baseY,
      radii: [r0, r1, r2],
      group,
      wobble: 0,
      wobbleDirX: 1,
      wobbleDirZ: 0,
      hp: 40,
      alive: true,
    });
  }

  /**
   * Applies impact damage at `(ix, iy, iz)` with blast radius & impulse.
   * Destroys struck blocks, triggers gravity collapse of unsupported upper
   * blocks, shatters snowmen, and returns debris pieces to spawn!
   */
  damageAt(
    ix: number,
    iy: number,
    iz: number,
    radius: number,
    power: number,
    onSnowmanShatter?: (sm: Snowman3D, dirX: number, dirZ: number, power: number) => void
  ): { debris: DebrisSpawn[]; hitStructureId: string | null; shatteredSnowman: boolean; hitIce: boolean } {
    const debris: DebrisSpawn[] = [];
    let hitStructureId: string | null = null;
    let shatteredSnowman = false;
    let hitIce = false;
    const affectedStructures = new Set<string>();

    // 1. Check blocks
    for (const b of this.blocks) {
      if (!b.alive) continue;
      const dx = b.x - ix;
      const dy = b.y - iy;
      const dz = b.z - iz;
      const d = Math.hypot(dx, dy, dz);
      const reach = radius + Math.max(b.sx, b.sy, b.sz) * 0.55;
      if (d > reach) continue;

      const falloff = clamp(1 - d / reach, 0.2, 1);
      b.hp -= power * falloff;
      hitStructureId = b.structureId;
      affectedStructures.add(b.structureId);
      if (b.isIce) hitIce = true;

      if (b.hp <= 0) {
        b.alive = false;
        this.dirty = true;
        const inv = 1 / (d || 1);
        const pieces = b.isIce ? 3 : 2;
        for (let k = 0; k < pieces; k++) {
          const sp = rnd(2.5, 6.5) * clamp(power / 60, 0.5, 1.8);
          debris.push({
            x: b.x + rnd(-0.25, 0.25),
            y: b.y + rnd(-0.15, 0.2),
            z: b.z + rnd(-0.25, 0.25),
            vx: (dx * inv + rnd(-0.4, 0.4)) * sp,
            vy: rnd(2.2, 6.2),
            vz: (dz * inv + rnd(-0.4, 0.4)) * sp,
            size: clamp(Math.min(b.sx, b.sy) * rnd(0.45, 0.72), 0.16, 0.48),
            color: b.isIce ? 0x9bd6ff : 0xeaf4ff,
            isIce: b.isIce,
          });
        }
      }
    }

    // 2. Cascading structural collapse for upper unsupported bricks!
    if (affectedStructures.size > 0) {
      for (const sid of affectedStructures) {
        const sBlocks = this.blocks.filter((b) => b.alive && b.structureId === sid);
        sBlocks.sort((a, b) => a.layer - b.layer);
        for (const b of sBlocks) {
          if (b.layer === 0) continue;
          // Check if any alive block on layer - 1 supports this block horizontally
          const supported = sBlocks.some(
            (sup) =>
              sup.alive &&
              sup.layer === b.layer - 1 &&
              Math.hypot(sup.x - b.x, sup.z - b.z) < 1.35
          );
          if (!supported) {
            b.alive = false;
            this.dirty = true;
            debris.push({
              x: b.x,
              y: b.y,
              z: b.z,
              vx: rnd(-2.2, 2.2),
              vy: rnd(0.5, 2.8),
              vz: rnd(-2.2, 2.2),
              size: clamp(Math.min(b.sx, b.sy) * 0.65, 0.22, 0.46),
              color: b.isIce ? 0x9bd6ff : 0xe6f2ff,
              isIce: b.isIce,
            });
          }
        }
        // If structure has no blocks left, clean up any attached lantern props too
        const remain = sBlocks.some((b) => b.alive);
        if (!remain) {
          const st = this.structures.find((s) => s.id === sid);
          if (st && st.kind !== "lantern" && st.kind !== "snowman") {
            st.alive = false;
            this.removeLanternsFor(sid, debris);
          }
        }
      }
    }

    // 3. Check standalone lanterns
    for (const l of this.lanterns) {
      if (!l.alive) continue;
      const d = Math.hypot(l.x - ix, l.y + 1.0 - iy, l.z - iz);
      if (d < radius + 0.7 && power > 32) {
        l.alive = false;
        this.propsGroup.remove(l.group);
        hitStructureId = l.structureId;
        const st = this.structures.find((s) => s.id === l.structureId);
        if (st && st.kind === "lantern") st.alive = false;
        for (let k = 0; k < 4; k++) {
          debris.push({
            x: l.x + rnd(-0.2, 0.2),
            y: l.y + 1.1,
            z: l.z + rnd(-0.2, 0.2),
            vx: rnd(-3, 3),
            vy: rnd(2, 5),
            vz: rnd(-3, 3),
            size: 0.2,
            color: k === 0 ? 0xffcb78 : 0x563c2c,
          });
        }
      }
    }

    // 4. Check snowmen
    for (const sm of this.snowmen) {
      if (!sm.alive) continue;
      const d = Math.hypot(sm.x - ix, sm.z - iz);
      if (d > radius + sm.radii[0] + 0.45) continue;
      hitStructureId = sm.id;
      const dx = sm.x - ix || 0.01;
      const dz = sm.z - iz || 0.01;
      const inv = 1 / Math.hypot(dx, dz);
      sm.hp -= power;
      if (sm.hp <= 0) {
        sm.alive = false;
        shatteredSnowman = true;
        this.propsGroup.remove(sm.group);
        const st = this.structures.find((s) => s.id === sm.id);
        if (st) st.alive = false;
        onSnowmanShatter?.(sm, dx * inv, dz * inv, power);
      } else {
        sm.wobble = 1.0;
        sm.wobbleDirX = dx * inv;
        sm.wobbleDirZ = dz * inv;
      }
    }

    return { debris, hitStructureId, shatteredSnowman, hitIce };
  }

  private removeLanternsFor(structureId: string, debris: DebrisSpawn[]): void {
    for (const l of this.lanterns) {
      if (l.alive && l.structureId === structureId) {
        l.alive = false;
        this.propsGroup.remove(l.group);
        debris.push({
          x: l.x,
          y: l.y + 0.8,
          z: l.z,
          vx: rnd(-2, 2),
          vy: rnd(2, 4.5),
          vz: rnd(-2, 2),
          size: 0.22,
          color: 0xffcb78,
        });
      }
    }
  }

  /**
   * Returns highest walkable structure deck Y (e.g. Ice Bridge arch or Watchtower top)
   * at `(wx, wz)`, or `-999` if none.
   */
  walkableDeckY(wx: number, wz: number, currentY: number): number {
    let best = -999;
    for (const b of this.nearby(wx, wz)) {
      if (!b.alive || !b.walkable) continue;
      // Rotate query point into brick local frame
      const dx = wx - b.x;
      const dz = wz - b.z;
      const c = Math.cos(-b.rotY);
      const s = Math.sin(-b.rotY);
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;
      if (Math.abs(lx) <= b.sx * 0.55 && Math.abs(lz) <= b.sz * 0.55) {
        const top = b.y + b.sy * 0.5;
        if (top <= currentY + 1.15 && top > best) best = top;
      }
    }
    return best;
  }

  /**
   * Sphere vs active solid structure blocks / snowmen collision.
   * Returns push vector & whether we hit something solid.
   */
  collideSphere(
    x: number,
    y: number,
    z: number,
    r: number
  ): { hit: boolean; nx: number; ny: number; nz: number; pen: number; structureId: string } | null {
    // Check snowmen first
    for (const sm of this.snowmen) {
      if (!sm.alive) continue;
      const dx = x - sm.x;
      const dz = z - sm.z;
      const dy = y - (sm.baseY + 1.1);
      const minR = sm.radii[0] + r;
      if (Math.abs(dy) < 1.35) {
        const d2 = dx * dx + dz * dz;
        if (d2 < minR * minR && d2 > 0.0001) {
          const d = Math.sqrt(d2);
          return { hit: true, nx: dx / d, ny: 0.15, nz: dz / d, pen: minR - d, structureId: sm.id };
        }
      }
    }

    // Check oriented boxes
    for (const b of this.nearby(x, z)) {
      if (!b.alive) continue;
      // Fast sphere cull
      const maxDim = Math.max(b.sx, b.sy, b.sz) * 0.65 + r;
      const dx = x - b.x;
      const dy = y - b.y;
      const dz = z - b.z;
      if (Math.abs(dx) > maxDim || Math.abs(dy) > maxDim || Math.abs(dz) > maxDim) continue;

      const c = Math.cos(-b.rotY);
      const s = Math.sin(-b.rotY);
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;

      const hx = b.sx * 0.5;
      const hy = b.sy * 0.5;
      const hz = b.sz * 0.5;

      const cx = clamp(lx, -hx, hx);
      const cy = clamp(dy, -hy, hy);
      const cz = clamp(lz, -hz, hz);

      const qx = lx - cx;
      const qy = dy - cy;
      const qz = lz - cz;
      const d2 = qx * qx + qy * qy + qz * qz;
      if (d2 >= r * r) continue;

      const d = Math.sqrt(d2);
      let lnx = 0;
      let lny = 1;
      let lnz = 0;
      let pen = r - d;
      if (d > 0.0001) {
        lnx = qx / d;
        lny = qy / d;
        lnz = qz / d;
      } else {
        // Inside box: push along shallowest axis
        const px = hx - Math.abs(lx);
        const py = hy - Math.abs(dy);
        const pz = hz - Math.abs(lz);
        if (py <= px && py <= pz) {
          lny = dy >= 0 ? 1 : -1;
          pen = py + r;
        } else if (px <= pz) {
          lnx = lx >= 0 ? 1 : -1;
          pen = px + r;
        } else {
          lnz = lz >= 0 ? 1 : -1;
          pen = pz + r;
        }
      }
      // Rotate normal back to world space
      const wc = Math.cos(b.rotY);
      const ws = Math.sin(b.rotY);
      const wnx = lnx * wc + lnz * ws;
      const wnz = -lnx * ws + lnz * wc;
      return { hit: true, nx: wnx, ny: lny, nz: wnz, pen, structureId: b.structureId };
    }
    return null;
  }

  /** Animates lantern flicker, snowman wobble, and flushes instanced brick transforms. */
  update(dt: number, t: number): void {
    // Snowman wobble decay
    for (const sm of this.snowmen) {
      if (!sm.alive) continue;
      if (sm.wobble > 0.005) {
        sm.wobble *= Math.exp(-5.5 * dt);
        const s = Math.sin(t * 24) * sm.wobble * 0.16;
        sm.group.rotation.z = -sm.wobbleDirX * s;
        sm.group.rotation.x = sm.wobbleDirZ * s;
      } else {
        sm.group.rotation.z = 0;
        sm.group.rotation.x = 0;
      }
    }

    // Lantern subtle warm flicker
    for (const l of this.lanterns) {
      if (!l.alive) continue;
      const flick = 1 + Math.sin(t * 6.5 + l.phase) * 0.06 + Math.sin(t * 15.2 + l.phase * 2) * 0.03;
      if (l.light) l.light.intensity = (l.halo.scale.x > 2.3 ? 7.5 : 5.5) * flick;
      l.halo.material.opacity = 0.85 * flick;
    }

    if (this.dirty) this.flushInstances();
  }

  private flushInstances(): void {
    this.dirty = false;
    let si = 0;
    let ii = 0;
    for (const b of this.blocks) {
      if (!b.alive) continue;
      _dummy.position.set(b.x, b.y, b.z);
      _dummy.rotation.set(0, b.rotY, 0);
      _dummy.scale.set(b.sx, b.sy, b.sz);
      _dummy.updateMatrix();
      if (b.isIce) {
        if (ii < MAX_ICE_BRICKS) {
          this.iceMesh.setMatrixAt(ii, _dummy.matrix);
          ii++;
        }
      } else {
        if (si < MAX_SNOW_BRICKS) {
          this.snowMesh.setMatrixAt(si, _dummy.matrix);
          // Slight subtle tint variation per snow brick for tactile masonry look
          const shade = 0.92 + ((b.id * 37) % 10) * 0.009;
          _color.setRGB(0.88 * shade, 0.94 * shade, 1.0 * shade);
          if (this.arena && b.layer === 3 && Math.abs(b.z) > 10) {
            _color.setHex(b.z > 0 ? 0xe2513a : 0x2484fc);
          }
          this.snowMesh.setColorAt(si, _color);
          si++;
        }
      }
    }
    this.snowMesh.count = si;
    this.iceMesh.count = ii;
    this.snowMesh.instanceMatrix.needsUpdate = true;
    if (this.snowMesh.instanceColor) this.snowMesh.instanceColor.needsUpdate = true;
    this.iceMesh.instanceMatrix.needsUpdate = true;
  }

  /** Shows / positions the translucent holographic build preview ghost. */
  setGhost(visible: boolean, kind: BuildKind, wx: number, wy: number, wz: number, rot: number): void {
    this.ghostGroup.visible = visible;
    if (!visible) return;
    if (this.ghostKind !== kind) {
      this.rebuildGhost(kind);
      this.ghostKind = kind;
    }
    this.ghostGroup.position.set(wx, wy, wz);
    this.ghostGroup.rotation.y = rot;
  }

  private rebuildGhost(kind: BuildKind): void {
    while (this.ghostGroup.children.length > 0) {
      const ch = this.ghostGroup.children[0] as THREE.Mesh;
      this.ghostGroup.remove(ch);
      ch.geometry?.dispose();
    }
    const mat = new THREE.MeshBasicMaterial({
      color: 0x8ad8ff,
      transparent: true,
      opacity: 0.34,
      wireframe: false,
      depthWrite: false,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xd0f0ff, transparent: true, opacity: 0.8 });

    const addBox = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      this.ghostGroup.add(m);
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(g), edgeMat);
      wire.position.set(x, y, z);
      this.ghostGroup.add(wire);
    };

    if (kind === "wall") {
      addBox(5.0, 2.0, 0.8, 0, 1.0, 0);
    } else if (kind === "igloo") {
      const g = new THREE.SphereGeometry(2.45, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
      const m = new THREE.Mesh(g, mat);
      this.ghostGroup.add(m);
      addBox(2.0, 1.2, 1.1, 0, 0.6, 2.6);
    } else if (kind === "tower") {
      addBox(3.1, 3.2, 3.1, 0, 1.6, 0);
    } else if (kind === "bridge") {
      addBox(2.7, 1.4, 6.8, 0, 0.7, 0);
    } else if (kind === "lantern") {
      addBox(0.5, 2.3, 0.7, 0, 1.15, 0.2);
    } else if (kind === "snowman") {
      for (const [r, y] of [
        [0.78, 0.65],
        [0.56, 1.62],
        [0.38, 2.38],
      ]) {
        const g = new THREE.SphereGeometry(r, 12, 10);
        const m = new THREE.Mesh(g, mat);
        m.position.y = y;
        this.ghostGroup.add(m);
      }
    }
  }

  clear(): void {
    this.structures.length = 0;
    this.blocks.length = 0;
    this.cells.clear();
    this.snowmen.length = 0;
    this.lanterns.length = 0;
    this.propsGroup.traverse(obj => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) obj.material.dispose();
    });
    while (this.propsGroup.children.length > 0) {
      this.propsGroup.remove(this.propsGroup.children[0]);
    }
    this.snowMesh.count = 0;
    this.iceMesh.count = 0;
    this.dirty = true;
  }

  serialize(): StructureWire[] {
    return this.structures
      .filter((s) => s.alive)
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        x: Math.round(s.x * 10) / 10,
        z: Math.round(s.z * 10) / 10,
        rot: Math.round(s.rot * 100) / 100,
        by: s.by,
      }));
  }

  aliveCount(): number {
    return this.structures.filter((s) => s.alive).length;
  }

  aliveSnowmenCount(): number {
    return this.snowmen.filter((s) => s.alive).length;
  }
}
