import * as THREE from "three";
import { hash1 } from "./util";

export interface ProceduralTextures {
  snowBump: THREE.CanvasTexture;
  snowRoughness: THREE.CanvasTexture;
  iceNormal: THREE.CanvasTexture;
  flakeSprite: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
}

/**
 * Generates crisp procedural PBR maps for snow, ice, and particles so the
 * single-file bundle needs zero external texture assets.
 */
export function createProceduralTextures(): ProceduralTextures {
  // 1. Snow micro-grain + crystal glint bump map
  const sbCanvas = document.createElement("canvas");
  sbCanvas.width = sbCanvas.height = 256;
  const sbg = sbCanvas.getContext("2d")!;
  const sbImg = sbg.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const n1 = hash1(x + y * 577, 13);
      const n2 = hash1(Math.floor(x / 3) + Math.floor(y / 3) * 311, 47);
      const glint = hash1(x * 7 + y * 997, 83) > 0.985 ? 255 : 0;
      const v = Math.min(255, Math.round(95 + n1 * 70 + n2 * 60 + glint * 0.45));
      sbImg.data[i] = sbImg.data[i + 1] = sbImg.data[i + 2] = v;
      sbImg.data[i + 3] = 255;
    }
  }
  sbg.putImageData(sbImg, 0, 0);
  const snowBump = new THREE.CanvasTexture(sbCanvas);
  snowBump.wrapS = snowBump.wrapT = THREE.RepeatWrapping;
  snowBump.repeat.set(16, 16);

  // 2. Snow roughness map: mostly matte powdery snow with tiny specular ice crystals
  const srCanvas = document.createElement("canvas");
  srCanvas.width = srCanvas.height = 256;
  const srg = srCanvas.getContext("2d")!;
  const srImg = srg.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const sparkle = hash1(x * 11 + y * 613, 109) > 0.972;
      const base = sparkle ? 28 : Math.round(185 + hash1(x + y * 419, 29) * 58);
      srImg.data[i] = srImg.data[i + 1] = srImg.data[i + 2] = base;
      srImg.data[i + 3] = 255;
    }
  }
  srg.putImageData(srImg, 0, 0);
  const snowRoughness = new THREE.CanvasTexture(srCanvas);
  snowRoughness.wrapS = snowRoughness.wrapT = THREE.RepeatWrapping;
  snowRoughness.repeat.set(18, 18);

  // 3. Glacial ice subtle fracture texture
  const icCanvas = document.createElement("canvas");
  icCanvas.width = icCanvas.height = 128;
  const icg = icCanvas.getContext("2d")!;
  icg.fillStyle = "#8080ff";
  icg.fillRect(0, 0, 128, 128);
  icg.strokeStyle = "rgba(210,235,255,0.45)";
  icg.lineWidth = 1.2;
  for (let k = 0; k < 28; k++) {
    const x0 = hash1(k, 3) * 128;
    const y0 = hash1(k, 9) * 128;
    const x1 = x0 + (hash1(k, 17) - 0.5) * 48;
    const y1 = y0 + (hash1(k, 23) - 0.5) * 48;
    icg.beginPath();
    icg.moveTo(x0, y0);
    icg.lineTo(x1, y1);
    icg.stroke();
  }
  const iceNormal = new THREE.CanvasTexture(icCanvas);
  iceNormal.wrapS = iceNormal.wrapT = THREE.RepeatWrapping;
  iceNormal.repeat.set(3, 3);

  // 4. Soft snowflake radial sprite
  const flCanvas = document.createElement("canvas");
  flCanvas.width = flCanvas.height = 64;
  const flg = flCanvas.getContext("2d")!;
  const fg = flg.createRadialGradient(32, 32, 0, 32, 32, 32);
  fg.addColorStop(0, "rgba(255,255,255,1)");
  fg.addColorStop(0.32, "rgba(232,245,255,0.85)");
  fg.addColorStop(0.7, "rgba(195,224,255,0.22)");
  fg.addColorStop(1, "rgba(180,215,255,0)");
  flg.fillStyle = fg;
  flg.fillRect(0, 0, 64, 64);
  const flakeSprite = new THREE.CanvasTexture(flCanvas);

  // 5. Warm halo sprite for lanterns & moon
  const glCanvas = document.createElement("canvas");
  glCanvas.width = glCanvas.height = 64;
  const glg = glCanvas.getContext("2d")!;
  const gg = glg.createRadialGradient(32, 32, 0, 32, 32, 32);
  gg.addColorStop(0, "rgba(255,244,214,0.95)");
  gg.addColorStop(0.28, "rgba(255,196,112,0.52)");
  gg.addColorStop(0.65, "rgba(255,152,72,0.12)");
  gg.addColorStop(1, "rgba(255,130,50,0)");
  glg.fillStyle = gg;
  glg.fillRect(0, 0, 64, 64);
  const glowSprite = new THREE.CanvasTexture(glCanvas);

  return { snowBump, snowRoughness, iceNormal, flakeSprite, glowSprite };
}

/**
 * Creates a twilight alpine sky dome with stars and an aurora ribbon.
 * The whole sky is pre-rendered once to an equirectangular canvas texture and
 * sampled with a cheap unlit material (zero per-pixel shader cost per frame!).
 */
export function createSkyDome(): THREE.Mesh {
  const w = 1024;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;

  // Base twilight gradient: zenith → horizon → below-horizon
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#03060e");
  grad.addColorStop(0.26, "#071022");
  grad.addColorStop(0.46, "#13233e");
  grad.addColorStop(0.52, "#1b2d4a");
  grad.addColorStop(0.68, "#0c1526");
  grad.addColorStop(1, "#060b15");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  // Warm twilight blush near the horizon
  const blush = g.createRadialGradient(w * 0.68, h * 0.5, 4, w * 0.68, h * 0.5, w * 0.34);
  blush.addColorStop(0, "rgba(255,146,104,0.30)");
  blush.addColorStop(0.45, "rgba(196,92,104,0.12)");
  blush.addColorStop(1, "rgba(90,60,120,0)");
  g.fillStyle = blush;
  g.fillRect(0, h * 0.24, w, h * 0.44);

  // Soft aurora ribbons high in the sky
  for (let band = 0; band < 4; band++) {
    const yBase = h * (0.2 + band * 0.055);
    const amp = 26 + band * 8;
    const aGrad = g.createLinearGradient(0, yBase - amp, 0, yBase + amp * 1.4);
    const hue = band % 2 === 0 ? "94,226,206" : "146,150,255";
    aGrad.addColorStop(0, `rgba(${hue},0)`);
    aGrad.addColorStop(0.45, `rgba(${hue},${0.11 - band * 0.018})`);
    aGrad.addColorStop(1, `rgba(${hue},0)`);
    g.strokeStyle = aGrad;
    g.lineWidth = amp * 1.5;
    g.lineCap = "round";
    g.beginPath();
    const phase = band * 1.9;
    for (let x = -20; x <= w + 20; x += 24) {
      const t = (x / w) * Math.PI * 2;
      const y = yBase + Math.sin(t * 2.2 + phase) * amp * 0.5 + Math.sin(t * 5.1 + phase * 2) * 8;
      if (x === -20) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }

  // Crisp star field (deterministic, denser toward zenith)
  for (let i = 0; i < 620; i++) {
    const sx = hash1(i, 211) * w;
    const sy = Math.pow(hash1(i, 223), 1.35) * h * 0.46;
    const r = 0.5 + Math.pow(hash1(i, 227), 4) * 1.6;
    const a = 0.35 + hash1(i, 229) * 0.65;
    const warm = hash1(i, 233) > 0.8;
    g.fillStyle = warm ? `rgba(255,232,205,${a})` : `rgba(214,234,255,${a})`;
    g.beginPath();
    g.arc(sx, sy, r, 0, Math.PI * 2);
    g.fill();
  }
  // A few bright hero stars with a soft halo
  for (let i = 0; i < 14; i++) {
    const sx = hash1(i, 307) * w;
    const sy = Math.pow(hash1(i, 311), 1.5) * h * 0.4;
    const halo = g.createRadialGradient(sx, sy, 0, sx, sy, 7);
    halo.addColorStop(0, "rgba(235,246,255,0.95)");
    halo.addColorStop(0.25, "rgba(190,224,255,0.45)");
    halo.addColorStop(1, "rgba(160,200,255,0)");
    g.fillStyle = halo;
    g.fillRect(sx - 8, sy - 8, 16, 16);
  }

  const skyTex = new THREE.CanvasTexture(c);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.magFilter = THREE.LinearFilter;
  skyTex.minFilter = THREE.LinearFilter;
  skyTex.generateMipmaps = false;

  const geo = new THREE.SphereGeometry(220, 28, 18);
  const mat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}
