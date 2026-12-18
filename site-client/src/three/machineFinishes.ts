import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// The USD uses scaled unit cubes without UVs. Round in metres first, then
// return to local space so the animation and the dimensions stay intact.
function bevel(mesh: THREE.Mesh, radius: number) {
  const { x, y, z } = mesh.getWorldScale(new THREE.Vector3());
  mesh.geometry.dispose();
  const segments = radius >= .01 ? 2 : 1;
  mesh.geometry = new RoundedBoxGeometry(x, y, z, segments, radius).scale(1 / x, 1 / y, 1 / z);
}

// R = height, G = roughness. Filtering the two together keeps fine scratches
// and orange peel from sparkling when the camera pulls back.
function finishMap(brushed: boolean) {
  const n = 256;
  const pixels = new Uint8Array(n * n * 4);
  let seed = 173;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  for (let y = 0; y < n; y++) {
    const strand = random();
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const relief = brushed ? strand * .8 + random() * .2 : (random() + random()) * .5;
      pixels[i] = relief * 255;
      pixels[i + 1] = 125 + 125 * relief;
      pixels[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(pixels, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// The front covers all face +Z in the showroom (= local -X in the USD).
// Project onto the folded faces too, so lettering never repeats on a return.
function finishUV(mesh: THREE.Mesh, top: number, bottom: number, panels = 1) {
  const { position, uv } = mesh.geometry.attributes;
  const x = mesh.matrixWorld.elements[12];
  const bay = panels > 1 ? Math.round((x + .078) / 1.024) : 0;
  for (let i = 0; i < uv.count; i++) {
    const u = position.getZ(i) + .5;
    const row = top + (.5 - position.getY(i)) * (bottom - top);
    uv.setXY(i, (bay + u) / panels, 1 - row / 1024);
  }
}

// Foot plates and anchor nuts sit outside the silhouette of the USD's square
// legs. Build in metres, then batch all of them into one static mesh.
function fitAnchors(root: THREE.Group, legs: THREE.Vector3[]) {
  if (!legs.length) return;
  const parts: THREE.BufferGeometry[] = [];
  for (const { x, z } of legs) {
    parts.push(new RoundedBoxGeometry(.33, .035, .29, 1, .004).translate(x, .018, z));
    for (const dx of [-.134, .134]) {
      for (const dz of [-.102, .102]) {
        parts.push(new THREE.CylinderGeometry(.021, .023, .034, 6).toNonIndexed()
          .translate(x + dx, .052, z + dz));
      }
    }
  }
  const geometry = mergeGeometries(parts);
  parts.forEach(g => g.dispose());
  geometry.applyMatrix4(root.matrixWorld.clone().invert());
  const anchors = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: '#59616a', roughness: .34, metalness: .62,
  }));
  anchors.receiveShadow = true;
  root.add(anchors);
}

function brushedSheet(material: THREE.MeshPhysicalMaterial) {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      // The camera is level, so the view and world axes are parallel.
      vec3 r = reflect(-normalize(vViewPosition), normal);
      vec3 p = cameraPosition - vViewPosition;
      float x = p.x + r.x * (p.z + 6.) / max(.1, -r.z);
      float bar = smoothstep(.31, .49, abs(fract(x / 1.03) - .5));
      float sheen = (.18 + .82 * (1. - bar)) * smoothstep(.5, .99, normal.y);
      outgoingLight += vec3(.24, .26, .29) * sheen * (1. - smoothstep(.2, 2.5, abs(x + 2.8)));
      #include <opaque_fragment>
    `);
  };
}

// Trace the reflection to the opposite bank of windows. It passes across
// all five panes as one image, sliding over the mechanism during the dolly.
function safetyGlass() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec3 world;
      varying vec2 panel;
      void main() {
        world = (modelMatrix * vec4(position, 1.)).xyz;
        panel = position.zy;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }
    `,
    fragmentShader: `
      varying vec3 world;
      varying vec2 panel;
      void main() {
        vec3 ray = world - cameraPosition;
        vec2 wall = world.xy + ray.xy * ((10.8 - world.z) / max(-ray.z, .1));
        // Slight bow in a pane, brightest near the window return.
        wall.x += panel.x * .022;
        vec2 pane = abs(fract((wall + vec2(.15, .37)) / vec2(.72, 1.28)) - .5);
        vec2 mullion = smoothstep(vec2(.405), vec2(.493), pane);
        float sky = (1. - mullion.x) * (1. - mullion.y);
        float sun = wall.x - .85 * wall.y;
        float reflection = (1. - smoothstep(.1, 1.75, abs(sun - .68))) * .24
                         + (1. - smoothstep(.06, .48, abs(sun - 4.63))) * .13;
        float highlight = .08 * smoothstep(.5, 1.55, wall.y);
        vec3 color = vec3(.002, .033, .027) + vec3(.61,.86,.96) * (reflection + highlight) * (.11 + .89 * sky);
        vec2 edge = (.5 - abs(panel)) * vec2(1.015, .48);
        float rim = min(edge.x, edge.y);
        float aa = max(fwidth(rim), .001);
        float seal = 1. - smoothstep(.02 - aa, .02 + aa, rim);
        color *= .24 + .76 * smoothstep(.022, .097, rim);
        color = mix(color, vec3(.009, .013, .013), seal);
        gl_FragColor = vec4(color, mix(.72, 1., seal));
        #include <colorspace_fragment>
      }
    `,
  });
}

export function detailMachine(root: THREE.Group, enamel: THREE.Texture) {
  const powder = finishMap(false);
  const steel = finishMap(true);
  const glass = safetyGlass();
  const legs: THREE.Vector3[] = [];
  enamel.colorSpace = THREE.SRGBColorSpace;
  powder.repeat.set(5, 1.4);
  root.traverseVisible(mesh => {
    if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshPhysicalMaterial)) return;
    const name = mesh.parent?.name ?? '';
    const m = mesh.material;
    if (/Left_side_(lower|upper)_panel$/.test(name)) {
      bevel(mesh, .014);
      const lower = name.endsWith('lower_panel');
      if (lower) finishUV(mesh, 270, 672, 5);
      else finishUV(mesh, 0, 270, 5);
      m.map = enamel;
      if (lower) {
        // On this fixed frontal dolly nothing crosses the outside of these
        // covers. Draw them last among opaque parts to occlude the fine
        // edge-on teeth whose MSAA depth samples can leak through the paint.
        mesh.renderOrder = 1;
        m.depthFunc = THREE.AlwaysDepth;
      }
      m.color.set('#f4f4f3');
      m.metalness = .12;
      m.roughness = .48;
      m.clearcoat = .17;
      m.clearcoatRoughness = .24;
      m.bumpMap = m.roughnessMap = powder;
      m.bumpScale = .00055;
    } else if (name.endsWith('Left_side_viewing_band')) {
      bevel(mesh, .007);
      m.dispose();
      mesh.material = glass;
      mesh.castShadow = false;
    } else if (/Main_welded_lower_chassis|Exchange_bed_side_beam/.test(name)) {
      bevel(mesh, .009);
      if (name.endsWith('Exchange_bed_side_beam')) finishUV(mesh, 678, 842);
      else finishUV(mesh, 850, 1016);
      m.map = enamel;
      m.color.set('#ededec');
      m.roughness = .46;
      m.metalness = .38;
      m.bumpMap = m.roughnessMap = powder;
      m.bumpScale = .00085;
    } else if (name.endsWith('Exchange_bed_leg') || name.startsWith('Guide_support_')) {
      if (name.endsWith('Exchange_bed_leg')) legs.push(new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld));
      bevel(mesh, .006);
      m.color.set('#343c43');
      m.roughness = .38;
      m.metalness = .38;
    } else if (name === 'Metal_sheet' || name.endsWith('Corner_structural_column')) {
      bevel(mesh, .003);
      if (name === 'Metal_sheet') brushedSheet(m);
      m.metalness = .78;
      m.roughness = .39;
      m.bumpMap = m.roughnessMap = steel;
      m.bumpScale = .00032;
    }
  });
  fitAnchors(root, legs);
  return () => {
    powder.dispose();
    steel.dispose();
    // Colour maps are released by the scene's material cleanup.
  };
}
