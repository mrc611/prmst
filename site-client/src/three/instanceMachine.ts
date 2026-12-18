import * as THREE from 'three';

type Source = THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
type Batch = { sources: Source[]; instances: THREE.InstancedMesh };

// USDLoader expands identical untextured parts into unique materials and buffers.
// Only group exact matches from this model.
function sameGeometry(a: Source, b: Source) {
  return Object.keys(a.geometry.attributes).every(name => {
    const x = a.geometry.getAttribute(name).array;
    const y = b.geometry.getAttribute(name).array;
    return x.length === y.length && x.every((n, i) => n === y[i]);
  });
}

export function instanceMachine(root: THREE.Group, clip?: THREE.AnimationClip) {
  // The initial pose is already applied. Mark descendants of a moving prim
  // separately: they need new world matrices, but their local transform is fixed.
  const animated = new Set<string>();
  for (const track of clip?.tracks ?? []) {
    const stride = track.getValueSize();
    if (track.values.some((v, i) => v !== track.values[i % stride])) {
      animated.add(track.name.slice(0, track.name.lastIndexOf('.')));
    }
  }
  const moving = new Set<THREE.Object3D>();
  root.traverse(node => {
    node.matrixAutoUpdate = animated.has(node.name);
    if (node.matrixAutoUpdate || (node.parent && moving.has(node.parent))) moving.add(node);
  });

  const groups = new Map<string, Source[][]>();
  root.traverseVisible(node => {
    if (!(node instanceof THREE.Mesh) || !node.visible || node.children.length) return;
    const { geometry, material: m } = node;
    if (!(m instanceof THREE.MeshPhysicalMaterial) || m.transparent || m.map || m.bumpMap ||
        geometry.index || !geometry.attributes.normal ||
        node.matrixWorld.determinant() <= 0) return;
    const key = [Object.keys(geometry.attributes).join(','), geometry.attributes.position.count, m.color.getHex(),
      m.metalness, m.roughness, m.emissive.getHex(), m.emissiveIntensity, m.side, node.castShadow].join('/');
    const matches = groups.get(key) ?? [];
    const existing = matches.find(bucket => sameGeometry(bucket[0], node));
    if (existing) existing.push(node);
    else matches.push([node]);
    groups.set(key, matches);
  });

  const batches: Batch[] = [];
  const inverse = root.matrixWorld.clone().invert();
  const local = new THREE.Matrix4();
  function upload({ sources, instances }: Batch) {
    for (let i = 0; i < sources.length; i++) {
      instances.setMatrixAt(i, local.multiplyMatrices(inverse, sources[i].matrixWorld));
    }
    instances.instanceMatrix.needsUpdate = true;
  }
  for (const matches of groups.values()) {
    for (const sources of matches) {
      if (sources.length < 3) continue;
      const { geometry, material } = sources[0];
      const instances = new THREE.InstancedMesh(geometry, material, sources.length);
      instances.matrixAutoUpdate = false;
      instances.castShadow = sources[0].castShadow;
      instances.receiveShadow = true;
      instances.frustumCulled = false;
      root.add(instances);
      // Keep every original transform available to the USD animation tracks.
      for (const source of sources) source.visible = false;
      const batch = { sources, instances };
      if (sources.some(source => moving.has(source))) {
        instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        batches.push(batch);
      }
      upload(batch);
    }
  }

  return () => batches.forEach(upload);
}
