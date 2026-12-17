import * as THREE from 'three';

type Source = THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
type Batch = { sources: Source[]; instances: THREE.InstancedMesh };

// USDLoader expands identical untextured parts into unique materials and buffers.
// Only group exact matches from this model.
function sameGeometry(a: Source, b: Source) {
  return ['position', 'normal'].every(name => {
    const x = a.geometry.getAttribute(name).array;
    const y = b.geometry.getAttribute(name).array;
    return x.length === y.length && x.every((n, i) => n === y[i]);
  });
}

export function instanceMachine(root: THREE.Group) {
  const groups = new Map<string, Source[][]>();
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh) || !node.visible || node.children.length) return;
    const { geometry, material: m } = node;
    if (!(m instanceof THREE.MeshPhysicalMaterial) || m.transparent || m.map ||
        geometry.index || !geometry.attributes.normal || Object.keys(geometry.attributes).length !== 2 ||
        node.matrixWorld.determinant() <= 0) return;
    const key = [geometry.attributes.position.count, m.color.getHex(),
      m.metalness, m.roughness, m.emissive.getHex(), m.emissiveIntensity, m.side].join('/');
    const matches = groups.get(key) ?? [];
    const existing = matches.find(bucket => sameGeometry(bucket[0], node));
    if (existing) existing.push(node);
    else matches.push([node]);
    groups.set(key, matches);
  });

  const batches: Batch[] = [];
  for (const matches of groups.values()) {
    for (const sources of matches) {
      if (sources.length < 3) continue;
      const { geometry, material } = sources[0];
      const instances = new THREE.InstancedMesh(geometry, material, sources.length);
      instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      instances.castShadow = instances.receiveShadow = true;
      instances.frustumCulled = false;
      root.add(instances);
      // Keep every original transform available to the USD animation tracks.
      for (const source of sources) source.visible = false;
      batches.push({ sources, instances });
    }
  }

  const inverse = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  return () => {
    inverse.copy(root.matrixWorld).invert();
    for (const { instances, sources } of batches) {
      for (let i = 0; i < sources.length; i++) {
        instances.setMatrixAt(i, local.multiplyMatrices(inverse, sources[i].matrixWorld));
      }
      instances.instanceMatrix.needsUpdate = true;
    }
  };
}
