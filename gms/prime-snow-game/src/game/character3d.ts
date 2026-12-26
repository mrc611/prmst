import * as THREE from "three";
import type { BodyMode } from "./protocol";
import { outfit, clamp, safeSuit } from "./util";

export interface CharacterRig {
  root: THREE.Group;
  body: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  scarfTail: THREE.Mesh;
  labelSprite: THREE.Sprite | null;
  jacketMat: THREE.MeshStandardMaterial;
  pantsMat: THREE.MeshStandardMaterial;
  hatMat: THREE.MeshStandardMaterial;
  scarfMat: THREE.MeshStandardMaterial;
  mittenMat: THREE.MeshStandardMaterial;
  packMat: THREE.MeshStandardMaterial;
  pomMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  teamColor?: string;
  suitIdx: number;
  labelText: string;
}

function makeLabelTexture(text: string, accentHex: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 256, 64);

  g.font = "600 26px Golos, system-ui, sans-serif";
  const tw = Math.min(200, g.measureText(text).width);
  const w = tw + 46;
  const h = 42;
  const x = (256 - w) / 2;
  const y = (64 - h) / 2;

  g.fillStyle = "rgba(7, 15, 27, 0.78)";
  g.beginPath();
  g.roundRect(x, y, w, h, h / 2);
  g.fill();
  g.strokeStyle = "rgba(206, 232, 255, 0.3)";
  g.lineWidth = 2;
  g.stroke();

  g.fillStyle = accentHex;
  g.beginPath();
  g.arc(x + 18, 32, 5.5, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = "#eef6ff";
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText(text, x + 31, 33, 200);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Shared geometries across every character rig (characters share silhouettes)
const G_LEG = new THREE.CapsuleGeometry(0.115, 0.34, 5, 8);
const G_BOOT = new THREE.BoxGeometry(0.22, 0.18, 0.34);
const G_JACKET = new THREE.CapsuleGeometry(0.32, 0.4, 6, 12);
const G_HEM = new THREE.TorusGeometry(0.3, 0.055, 5, 12);
const G_PACK = new THREE.BoxGeometry(0.36, 0.42, 0.2);
const G_SLEEVE = new THREE.CapsuleGeometry(0.095, 0.36, 5, 8);
const G_MITTEN = new THREE.SphereGeometry(0.11, 8, 6);
const G_SCARF_RING = new THREE.TorusGeometry(0.24, 0.075, 6, 14);
const G_SCARF_TAIL = new THREE.BoxGeometry(0.14, 0.06, 0.48);
const G_SKULL = new THREE.SphereGeometry(0.26, 14, 12);
const G_BEANIE = new THREE.SphereGeometry(0.282, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
const G_CUFF = new THREE.TorusGeometry(0.265, 0.052, 6, 14);
const G_POM = new THREE.SphereGeometry(0.095, 8, 6);
const G_GFRAME = new THREE.BoxGeometry(0.36, 0.13, 0.1);
const G_GLENS = new THREE.BoxGeometry(0.31, 0.095, 0.05);

export function createCharacterRig(suitIndex: number, labelText = ""): CharacterRig {
  const sIdx = safeSuit(suitIndex);
  const suit = outfit(sIdx);

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const jacketMat = new THREE.MeshStandardMaterial({ color: suit.jacket, roughness: 0.72, metalness: 0.05 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: suit.pants, roughness: 0.82 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x16202d, roughness: 0.78 });
  const skinMat = new THREE.MeshStandardMaterial({ color: suit.skin, roughness: 0.7 });
  const hatMat = new THREE.MeshStandardMaterial({ color: suit.hat, roughness: 0.85 });
  const pomMat = new THREE.MeshStandardMaterial({ color: suit.pom, roughness: 0.9 });
  const scarfMat = new THREE.MeshStandardMaterial({ color: suit.scarf, roughness: 0.85 });
  const mittenMat = new THREE.MeshStandardMaterial({ color: suit.mitten, roughness: 0.8 });
  const goggleFrameMat = new THREE.MeshStandardMaterial({ color: 0x151e2c, roughness: 0.4, metalness: 0.3 });
  const goggleLensMat = new THREE.MeshStandardMaterial({
    color: 0x67b8f5,
    emissive: 0x1e5c8e,
    emissiveIntensity: 0.35,
    roughness: 0.12,
    metalness: 0.65,
  });

  // ---- Legs (hip pivot at y = 0.62) ----
  const makeLeg = (sx: number) => {
    const g = new THREE.Group();
    g.position.set(sx, 0.62, 0);
    const leg = new THREE.Mesh(G_LEG, pantsMat);
    leg.position.y = -0.26;
    leg.castShadow = true;
    g.add(leg);
    const boot = new THREE.Mesh(G_BOOT, bootMat);
    boot.position.set(0, -0.53, 0.05);
    boot.castShadow = true;
    g.add(boot);
    return g;
  };
  const leftLeg = makeLeg(-0.16);
  const rightLeg = makeLeg(0.16);
  body.add(leftLeg, rightLeg);

  // ---- Torso (quilted puffer parka) ----
  const torso = new THREE.Group();
  torso.position.y = 0.66;
  body.add(torso);

  const jacket = new THREE.Mesh(G_JACKET, jacketMat);
  jacket.scale.set(1.06, 1.0, 0.84);
  jacket.position.y = 0.38;
  jacket.castShadow = jacket.receiveShadow = true;
  torso.add(jacket);

  // Subtle quilted hem ring
  const hem = new THREE.Mesh(G_HEM, jacketMat);
  hem.rotation.x = Math.PI / 2;
  hem.scale.set(1.04, 0.84, 1);
  hem.position.y = 0.08;
  torso.add(hem);

  // Backpack / snow pack on the back so overhead view reads facing direction clearly!
  const packMat = new THREE.MeshStandardMaterial({ color: suit.dark, roughness: 0.78 });
  const pack = new THREE.Mesh(G_PACK, packMat);
  pack.position.set(0, 0.4, -0.28);
  pack.castShadow = true;
  torso.add(pack);

  // ---- Arms (shoulder pivot at y = 0.62 inside torso) ----
  const makeArm = (sx: number) => {
    const g = new THREE.Group();
    g.position.set(sx, 0.6, 0);
    const sleeve = new THREE.Mesh(G_SLEEVE, jacketMat);
    sleeve.position.y = -0.22;
    sleeve.castShadow = true;
    g.add(sleeve);
    const mitten = new THREE.Mesh(G_MITTEN, mittenMat);
    mitten.position.y = -0.46;
    mitten.castShadow = true;
    g.add(mitten);
    return g;
  };
  const leftArm = makeArm(-0.4);
  const rightArm = makeArm(0.4);
  torso.add(leftArm, rightArm);

  // ---- Scarf ring + fluttering tail ----
  const scarfRing = new THREE.Mesh(G_SCARF_RING, scarfMat);
  scarfRing.rotation.x = Math.PI / 2;
  scarfRing.position.y = 0.76;
  torso.add(scarfRing);

  const scarfTail = new THREE.Mesh(G_SCARF_TAIL, scarfMat);
  scarfTail.position.set(0.12, 0.72, -0.34);
  scarfTail.castShadow = true;
  torso.add(scarfTail);

  // ---- Head + ski goggles + beanie + pom-pom ----
  const head = new THREE.Group();
  head.position.y = 0.98;
  torso.add(head);

  const skull = new THREE.Mesh(G_SKULL, skinMat);
  skull.castShadow = true;
  head.add(skull);

  const beanie = new THREE.Mesh(G_BEANIE, hatMat);
  beanie.position.y = 0.03;
  beanie.rotation.x = -0.18;
  beanie.castShadow = true;
  head.add(beanie);

  const cuff = new THREE.Mesh(G_CUFF, scarfMat);
  cuff.rotation.x = Math.PI / 2 - 0.16;
  cuff.position.set(0, 0.05, -0.02);
  head.add(cuff);

  const pom = new THREE.Mesh(G_POM, pomMat);
  pom.position.set(0, 0.34, -0.05);
  pom.castShadow = true;
  head.add(pom);

  // Ski goggles facing +Z
  const gFrame = new THREE.Mesh(G_GFRAME, goggleFrameMat);
  gFrame.position.set(0, 0.04, 0.22);
  head.add(gFrame);
  const gLens = new THREE.Mesh(G_GLENS, goggleLensMat);
  gLens.position.set(0, 0.04, 0.255);
  head.add(gLens);

  // ---- Optional floating name badge ----
  let labelSprite: THREE.Sprite | null = null;
  if (labelText) {
    const tex = makeLabelTexture(labelText, suit.light);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    labelSprite = new THREE.Sprite(mat);
    labelSprite.position.set(0, 2.38, 0);
    labelSprite.scale.set(2.4, 0.6, 1);
    labelSprite.renderOrder = 20;
    root.add(labelSprite);
  }

  return {
    root,
    body,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    scarfTail,
    labelSprite,
    jacketMat,
    pantsMat,
    hatMat,
    scarfMat,
    mittenMat,
    skinMat, packMat, pomMat,
    suitIdx: sIdx,
    labelText,
  };
}

export function applySuitToRig(rig: CharacterRig, suitIndex: number, labelText?: string, teamColor?: string): void {
  const sIdx = safeSuit(suitIndex);
  if (rig.suitIdx === sIdx && teamColor === rig.teamColor && (labelText === undefined || labelText === rig.labelText)) return;
  const suit = outfit(sIdx);
  if (rig.suitIdx !== sIdx || teamColor !== rig.teamColor) {
    rig.teamColor = teamColor;
    rig.packMat.color.set(teamColor ?? suit.dark);
    rig.pomMat.color.set(suit.pom);
    rig.skinMat.color.set(suit.skin);
    rig.suitIdx = sIdx;
    rig.jacketMat.color.set(teamColor ?? suit.jacket);
    rig.pantsMat.color.set(suit.pants);
    rig.hatMat.color.set(suit.hat);
    rig.scarfMat.color.set(suit.scarf);
    rig.mittenMat.color.set(suit.mitten);
  }
  if (labelText !== undefined && rig.labelSprite && labelText !== rig.labelText) {
    rig.labelText = labelText;
    const oldMap = rig.labelSprite.material.map;
    rig.labelSprite.material.map = makeLabelTexture(labelText, suit.light);
    rig.labelSprite.material.needsUpdate = true;
    oldMap?.dispose();
  }
}

export function animateCharacterRig(
  rig: CharacterRig,
  opts: {
    mode: BodyMode;
    speed: number;
    runPhase: number;
    holding: boolean;
    digging: boolean;
    yaw: number;
    ragPitch: number;
    ragRoll: number;
    spawnT: number;
    t: number;
  }
): void {
  const { mode, speed, runPhase, holding, digging, yaw, ragPitch, ragRoll, spawnT, t } = opts;

  if (mode === "down" && spawnT <= 0.01) {
    rig.root.visible = false;
    return;
  }
  rig.root.visible = true;

  const sc = clamp(spawnT, 0.05, 1);
  const squash = sc < 1 ? 1 + Math.sin(sc * Math.PI) * 0.12 : 1;
  rig.body.scale.set(sc / squash, sc * squash, sc / squash);
  rig.body.rotation.y = yaw;

  const run = clamp(speed / 6.5, 0, 1.25);

  if (mode === "rag") {
    rig.body.rotation.x = ragPitch;
    rig.body.rotation.z = ragRoll;
    const flail = Math.sin(t * 16) * 1.1;
    rig.leftArm.rotation.x = -1.8 + flail;
    rig.rightArm.rotation.x = -1.8 - flail;
    rig.leftArm.rotation.z = -0.6;
    rig.rightArm.rotation.z = 0.6;
    rig.leftLeg.rotation.x = flail * 0.8;
    rig.rightLeg.rotation.x = -flail * 0.8;
    rig.torso.rotation.x = 0;
    rig.scarfTail.rotation.x = 0.7;
    return;
  }

  rig.body.rotation.x = 0;
  rig.body.rotation.z = 0;

  if (mode === "air") {
    rig.leftLeg.rotation.x = 0.45;
    rig.rightLeg.rotation.x = -0.35;
    rig.leftArm.rotation.x = -1.2;
    rig.rightArm.rotation.x = -1.2;
    rig.leftArm.rotation.z = -0.35;
    rig.rightArm.rotation.z = 0.35;
    rig.torso.rotation.x = 0.12;
  } else {
    const sw = Math.sin(runPhase);
    rig.leftLeg.rotation.x = sw * 0.85 * run;
    rig.rightLeg.rotation.x = -sw * 0.85 * run;
    rig.torso.position.y = 0.66 + Math.abs(Math.cos(runPhase)) * 0.06 * run;
    rig.torso.rotation.x = run * 0.14 + (holding ? 0.16 : 0);

    if (holding) {
      // Arms reach forward to roll/carry the snowball
      rig.leftArm.rotation.x = -1.15;
      rig.rightArm.rotation.x = -1.15;
      rig.leftArm.rotation.z = 0.22;
      rig.rightArm.rotation.z = -0.22;
    } else if (digging) {
      const scoop = Math.sin(t * 14) * 0.45;
      rig.leftArm.rotation.x = -1.0 + scoop;
      rig.rightArm.rotation.x = -1.0 + scoop;
      rig.leftArm.rotation.z = 0.15;
      rig.rightArm.rotation.z = -0.15;
    } else {
      rig.leftArm.rotation.x = -sw * 0.78 * run;
      rig.rightArm.rotation.x = sw * 0.78 * run;
      rig.leftArm.rotation.z = -0.12 - run * 0.1;
      rig.rightArm.rotation.z = 0.12 + run * 0.1;
    }
  }

  // Fluttering scarf tail
  rig.scarfTail.rotation.x = -0.25 - run * 0.45 + Math.sin(t * 9 + runPhase) * (0.1 + run * 0.18);
  rig.scarfTail.rotation.y = Math.cos(t * 7) * (0.08 + run * 0.16);
}
