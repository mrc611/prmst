import {machines} from './catalog'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { concreteFloor, randomSource, surface } from './sceneryFloor'

const steel = 0x364958, navy = 0x233d52, zinc = 0x97a4ab, black = 0x212932
const orange = 0xf57924, yellow = 0xffb024, white = 0xc4cacb
const halfPi = Math.PI / 2

function lighting(scene: T.Scene, mobile: boolean) {
  scene.background = new T.Color(0xe2f3ff)
  scene.fog = new T.FogExp2(0xcfdbe6, 0.00034)
  const skyLight = new T.HemisphereLight(0xe3f0ff, 0xb19c83, 1.21)
  // Cool window fill provides a rim on the machinery without an expensive
  // environment-map convolution on startup.
  const fill = new T.DirectionalLight(0xcfe9ff, 0.39)
  fill.position.set(-15, 11, -6)
  const sun = new T.DirectionalLight(0xffe3bb, 3.53)
  sun.position.set(22, 34, 15)
  sun.castShadow = true
  const size = mobile ? 1024 : 2048
  sun.shadow.mapSize.set(size, size)
  Object.assign(sun.shadow.camera, { left: -25.5, right: 25.5, bottom: -22, top: 26, near: 5, far: 78 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.00018
  sun.shadow.normalBias = 0.026
  sun.shadow.radius = 1.4
  scene.add(sun, skyLight, fill)
}

// Geometry is baked by material into instance buffers once. None of the
// thousands of individual structural elements need a scene graph node.
class Structure {
  private solid = new T.BoxGeometry()
  private cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 12)
  private wrapped = new RoundedBoxGeometry(1, 1, 1, 1, 0.085)
  private paint = new T.MeshStandardMaterial({ roughness: 0.64, metalness: 0.16 })
  private galvanized = new T.MeshStandardMaterial({ roughness: 0.34, metalness: 0.56 })
  private film = new T.MeshStandardMaterial({ roughness: 0.32 })
  private light = new T.MeshBasicMaterial({ toneMapped: false })
  private glass = new T.BoxGeometry()
  private sky = new T.MeshBasicMaterial({ toneMapped: false, vertexColors: true })
  private batches = new Map<string, {
    geo: T.BufferGeometry; mat: T.Material; shadow: boolean
    instances: { m: T.Matrix4; tint: T.Color }[]
  }>()
  private dummy = new T.Object3D()

  constructor() {
    const positions = this.glass.getAttribute('position')
    const colors = new Float32Array(3 * positions.count)
    for (let i = 0; i < positions.count; i++) {
      new T.Color(positions.getY(i) > 0 ? 0xb2d9fc : 0xfffbea).toArray(colors, i * 3)
    }
    this.glass.setAttribute('color', new T.BufferAttribute(colors, 3))
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number,
      kind: 'frame' | 'trim' | 'metal' | 'light' | 'wrap' | 'pipe' | 'glass' = 'trim', rz = 0, rx = 0) {
    const geo = kind === 'pipe' ? this.cylinder : kind === 'wrap' ? this.wrapped : kind === 'glass' ? this.glass : this.solid
    const mat = kind === 'glass' ? this.sky : kind === 'light' ? this.light : kind === 'pipe' || kind === 'metal'
      ? this.galvanized : kind === 'wrap' ? this.film : this.paint
    if (!this.batches.has(kind))
      this.batches.set(kind, { geo, mat, shadow: kind === 'frame' || kind === 'wrap', instances: [] })
    this.dummy.position.set(x, y, z)
    this.dummy.rotation.set(rx, 0, rz)
    this.dummy.scale.set(w, h, d)
    this.dummy.updateMatrix()
    this.batches.get(kind)!.instances.push({ m: this.dummy.matrix.clone(), tint: new T.Color(color) })
  }

  finish(scene: T.Scene) {
    for (const [name, { geo, mat, shadow, instances }] of this.batches) {
      const mesh = new T.InstancedMesh(geo, mat, instances.length)
      mesh.name = 'hangar-' + name
      instances.forEach(({ m, tint }, i) => {
        mesh.setMatrixAt(i, m)
        mesh.setColorAt(i, tint)
      })
      mesh.castShadow = shadow
      mesh.receiveShadow = name !== 'light'
      scene.add(mesh)
    }
  }
}

function structure(b: Structure, mobile: boolean) {
  // Full-height exterior cladding with a continuous glazed clerestory.
  for (let side of [-1, 1]) for (const across of [true, false]) {
    const wall = (x: number, y: number, inset: number, w: number, h: number, depth: number,
      color: number, kind: Parameters<Structure['box']>[7] = 'trim') => {
      const v = side * (18 - inset)
      if (across) b.box(x, y, v, w, h, depth, color, kind)
      else b.box(v, y, x, depth, h, w, color, kind)
    }
    const fullWall = (y: number, inset: number, h: number, depth: number, color: number,
      kind: Parameters<Structure['box']>[7] = 'trim') => wall(0, y, inset, 36, h, depth, color, kind)
    fullWall(3.12, 0, 6.24, 0.14, 0x9fafb8, 'frame')
    wall(0, 9.9, 0, 36, 1.9, 0.14, 0x96a3ad, 'frame')
    fullWall(1.32, 0.09, 2.64, 0.12, 0x345267)
    fullWall(2.64, 0.1, 0.15, 0.12, yellow)
    fullWall(0.17, 0.17, 0.34, 0.11, black)
    wall(0, 7.57, 0, 36, 2.77, 0.08, 0xffffff, 'glass')
    for (const y of [6.22, 7.57, 8.94])
      wall(0, y, 0.13, 36, y === 7.57 ? 0.075 : 0.2, 0.24, steel, 'frame')
    for (let x = -18; x <= 18; x += 1.2) wall(x, 7.58, 0.16, 0.08, 2.7, 0.19, steel, 'frame')
    for (let x = -18; x < 18; x += mobile ? 0.4 : 0.235) {
      wall(x, 4.42, 0.085, 0.06, 3.4, 0.045, 0x8395a2)
      wall(x, 9.86, 0.085, 0.06, 1.67, 0.045, 0x8395a2)
    }
    for (let x = -18; x <= 18; x += 6) {

      wall(x, 5.35, 0.34, 0.16, 10.7, 0.5, steel, 'frame')
      wall(x, 5.35, 0.56, 0.4, 10.7, 0.065, navy)
      wall(x, 0.09, 0.5, 0.72, 0.18, 0.9, black)
      wall(x, 0.65, 0.44, 0.47, 1.2, 0.45, yellow)
      for (const y of [0.44, 0.86]) wall(x, y, 0.44, 0.48, 0.15, 0.48, black)
    }
  }
  // Opaque roof sheets and transparent-to-sunlight milky skylights.
  for (let i = -2; i <= 2; i++) {
    const x = i * 7.2, glass = i === 0 ? 5.15 : 4.05
    b.box(x, 10.85, 0, glass, 0.05, 36, 0xf3faff, 'light')
    for (const s of [-1, 1]) {
      b.box(x + (glass + 7.2) / 4 * s, 10.8, 0, (7.2 - glass) / 2, 0.13, 36, 0x9aa4a6, 'frame')
      b.box(x + glass * 0.5 * s, 10.7, 0, 0.12, 0.26, 36, steel, 'frame')
    }
    b.box(x, 10.74, 0, 0.06, 0.1, 36, steel)
    for (let z = -17; z <= 17; z += 1.5) b.box(x, 10.72, z, glass, 0.1, 0.065, steel)
  }
  for (let z = -17.5; z <= 17.5; z += 5) {
    for (const y of [8.68, 10.47]) {
      b.box(0, y, z, 35.7, 0.24, 0.1, steel, 'frame')
      for (const s of [-1, 1]) b.box(0, y + s * 0.12, z, 35.7, 0.055, 0.32, navy)
    }
    for (let i = 0; i < 20; i++) {
      const x = -16.625 + i * 1.75
      b.box(x, 9.57, z, 2.42, 0.15, 0.13, steel, 'frame', (i % 2 ? -1 : 1) * 0.79)
      b.box(x - 0.875, i % 2 ? 10.4 : 8.78, z, 0.37, 0.33, 0.18, navy)
    }
    for (const x of [-11, -3.7, 3.7, 11]) {
      b.box(x, 8.17, z, 0.05, 0.98, 0.05, black)
      b.box(x, 7.74, z, 2.1, 0.17, 0.41, steel)
      b.box(x, 7.64, z, 2.04, 0.06, 0.38, 0xfffaed, 'light')
    }
  }
  // Red sprinkler mains, cable trays, utility runs along the building perimeter.
  for (const s of [-1, 1]) {
    for (const [x, y, d, color] of [[16.74, 5.92, 0.18, 0xbf3327], [16.74, 5.6, 0.29, zinc],
      [13.21, 8.37, 0.12, 0xad3524], [2.1, 8.31, 0.075, zinc]]) {
      b.box(s * x, y, 0, d, 35.8, d, color, 'pipe', 0, halfPi)
      for (let z = -16; z <= 16; z += 4) b.box(s * x, y, z, d + 0.06, 0.1, d + 0.06, steel, 'pipe', 0, halfPi)
    }
    for (const x of [6.5, 7]) b.box(s * x, 8.23, 0, 0.055, 0.18, 35.8, zinc, 'metal')
    for (let z = -17.5; z < 18; z += 0.4) b.box(s * 6.75, 8.17, z, 0.5, 0.04, 0.055, zinc, 'metal')
    for (const y of [5.57, 5.86]) b.box(0, y, 16.95 * s, 0.18, 34, 0.18, y < 5.8 ? zinc : orange, 'pipe', halfPi)
  }
}

function storage(b: Structure) {
  const rand = randomSource(23224)
  function racks(centerX: number, z: number, bays: number, facing: number) {
    const span = 2.85
    const min = centerX - span * bays / 2
    for (let i = 0; i <= bays; i++) {
      const x = min + span * i
      for (const s of [-1, 1]) {
        b.box(x, 2.72, z + s * 0.61, 0.105, 5.44, 0.11, 0x226493, 'frame')
        b.box(x, 0.26, z + s * 0.61, 0.18, 0.52, 0.18, yellow)
      }
      for (let k = 0; k < 5; k++) b.box(x, 0.65 + k, z, 0.06, 1.51, 0.05, steel, 'trim', 0, k % 2 ? -0.87 : 0.87)
    }
    for (let row = 0; row < 3; row++) {
      const y = 0.2 + row * 1.8
      for (const s of [-1, 1])
        b.box(centerX, y, z + s * 0.6, span * bays, 0.145, 0.12, orange, 'frame')
      b.box(centerX, y, z, span * bays, 0.1, 1.15, steel, 'frame')
      for (let i = 0; i < bays * 2; i++) {
        const x = min + span * (i * 0.5 + 0.39)
        b.box(x, y, z + facing * 0.67, 0.4, 0.098, 0.013, white)
        if (rand() < 0.135) continue
        b.box(x, y + 0.15, z, 1.25, 0.16, 1.22, 0x916b45)
        for (const s of [-1, 1]) b.box(x + s * 0.28, y + 0.149, z + facing * 0.614, 0.41, 0.08, 0.01, black)
        if (rand() > 0.45) {
          const h = 1.09 + 0.32 * rand()
          b.box(x, y + 0.23 + h / 2, z, 1.2, h, 1.17, rand() < 0.6 ? 0xd6d5c9 : 0xa8b8bf, 'wrap')
          for (const s of [-1, 1]) {
            b.box(x + s * 0.34, y + 0.23 + h / 2, z + facing * 0.59, 0.037, h, 0.013, steel)
            b.box(x, y + 0.23 + h * (s > 0 ? 0.8 : 0.3), z + facing * 0.59, 1.09, 0.025, 0.013, zinc)
          }
          b.box(x + 0.07, y + 0.7, z + facing * 0.601, 0.3, 0.2, 0.015, 0xfdf9ed)
        } else {
          const rows = rand() < 0.74 ? 3 : 2
          for (let j = 0; j < rows; j++) for (const s of [-1, 1]) {
            const xx = x + s * 0.295, yy = y + 0.43 + 0.415 * j
            b.box(xx, yy, z, 0.57, 0.397, 1.13, rand() < 0.4 ? 0xb78a5d : 0xc99c68)
            b.box(xx, yy, z + facing * 0.571, 0.064, 0.397, 0.01, 0x9b704b)
            b.box(xx + 0.13, yy - 0.05, z + facing * 0.571, 0.143, 0.09, 0.01, white)
          }
        }
      }
    }
  }
  racks(-13.6, -12.3, 2, 1)
  racks(-0.55, -12.3, 4, 1)
  racks(12, -14.7, 3, 1)
  // Rear crash rails delineate the reserved stores behind the line.
  for (const [x, width] of [[-13.55, 6.5], [5.1, 22.7]]) {
    for (const y of [0.37, 0.92]) b.box(x, y, -10.25, width, 0.1, 0.11, yellow, 'frame')
    const n = Math.ceil(width / 2.1)
    for (let i = 0; i <= n; i++) {
      const xx = x - width / 2 + width * i / n
      b.box(xx, 0.51, -10.25, 0.138, 1.02, 0.138, yellow, 'frame')
      b.box(xx, 0.117, -10.25, 0.24, 0.234, 0.24, black)
      b.box(xx, 0.76, -10.25, 0.146, 0.14, 0.146, black)
    }
  }
  // Vehicle roller shutters and steel side doors. Keep the warehouse slots clear.
  for (const side of [-1, 1]) {
    for (const z of [-6, 7.45]) {
      b.box(17.65 * side, 2.68, z, 0.25, 5.36, 5, black, 'frame')
      b.box(17.5 * side, 2.58, z, 0.09, 5.16, 4.58, 0x6a7881)
      for (let y = 0.14; y < 5.18; y += 0.155)
        b.box(17.436 * side, y, z, 0.044, 0.03, 4.58, steel)
      for (let n = -1; n <= 1; n++) {
        b.box(17.4 * side, 2.08, z + n * 1.38, 0.11, 0.48, 1.09, black)
        b.box(17.337 * side, 2.08, z + n * 1.38, 0.027, 0.34, 0.94, 0xa6bec8, 'light')
      }
      for (const s of [-1, 1]) {
        b.box(17.1 * side, 0.64, z + s * 2.32, 0.24, 1.28, 0.24, yellow, 'pipe')
        for (const y of [0.52, 0.96]) b.box(17.1 * side, y, z + s * 2.32, 0.246, 0.15, 0.246, black, 'pipe')
      }
      b.box(17.36 * side, 5.34, z, 0.31, 0.34, 4.9, navy)
      b.box(17.19 * side, 5.22, z, 0.11, 0.085, 2.15, 0xfff5e6, 'light')
    }
    for (const x of [-13.6, -3.8, 3.8, 13.6]) {
      b.box(x, 1.2, 17.66 * side, 1.41, 2.4, 0.19, black)
      b.box(x, 1.16, 17.54 * side, 1.24, 2.31, 0.09, 0x687e8a)
      b.box(x, 1.51, 17.48 * side, 0.66, 0.48, 0.055, 0x1d3440)
      b.box(x, 1.05, 17.42 * side, 1.04, 0.072, 0.14, zinc, 'metal')
      b.box(x, 2.64, 17.46 * side, 0.84, 0.24, 0.13, 0x209255, 'light')
      b.box(x, 2.64, 17.381 * side, 0.42, 0.11, 0.036, white, 'light')
    }
    for (const x of [-15, -8, 0, 8, 15]) {
      b.box(x, 4.08, 17.49 * side, 2.43, 1.45, 0.29, steel)
      b.box(x, 4.08, 17.31 * side, 2.28, 1.3, 0.1, black)
      for (let i = 0; i < 12; i++) b.box(x, 3.48 + 0.107 * i, 17.2 * side, 2.27, 0.052, 0.15, zinc, 'metal')
    }
  }
}

function signs(scene: T.Scene, b: Structure) {
  const sign = (n: string, text: string, x: number, z: number, width: number, back = false) => {
    const h = 0.87, y = back ? 4.1 : 4.73
    const c = surface(Math.round(200 * width), 174)
    const w = c.canvas.width
    c.fillStyle = '#1a2834'
    c.fillRect(0, 0, w, 174)
    c.fillStyle = '#e2513a'
    c.fillRect(0, 0, 174, 174)
    c.fillStyle = '#ffffff'
    c.font = '900 118px Arial, sans-serif'
    c.textAlign = 'center'
    c.fillText(n, 87, 130, 146)
    c.fillStyle = '#f4f6f6'
    c.font = 'bold 91px Arial, sans-serif'
    c.fillText(text, (w + 174) / 2, 119, w - 246)
    c.fillStyle = '#8696a0'
    for (const x of [12, w - 12]) for (const y of [14, 160]) {
      c.beginPath()
      c.arc(x, y, 3.5, 0, Math.PI * 2)
      c.fill()
    }
    const map = new T.CanvasTexture(c.canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    const face = new T.Mesh(new T.PlaneGeometry(width, h), new T.MeshBasicMaterial({ map, toneMapped: false }))
    face.position.set(x, y, z + (back ? -0.083 : 0.083))
    if (back) face.rotation.y = Math.PI
    scene.add(face)
    b.box(x, y, z, width + 0.06, h + 0.06, 0.16, black, 'frame')
    b.box(x, 8.35, z, width, 0.16, 0.22, steel)
    for (const s of [-1, 1]) {
      const xx = x + s * width * 0.393
      b.box(xx, (10.68 + y) / 2, z, 0.032, 10.68 - y, 0.032, black)
      b.box(xx, y + 0.51, z, 0.109, 0.126, 0.12, steel)
    }
  }
  for (const [i, m] of machines.entries()) sign('0'+(i+1),m.name.toUpperCase(),m.x,m.z,4.35)
  sign('04','ПРАЙМПАРК',0,16.5,4.5,true)
}

// Scattering is strongest near a skylight, fading to zero before it
// reaches the floor. All the shafts share a single transparent draw call.
function sunbeams(scene: T.Scene) {
  const c = surface(256, 128)
  const rand = randomSource(764)
  const fade = c.createLinearGradient(0, 0, 0, 128)
  fade.addColorStop(0, 'rgba(255,250,225,.04)')
  fade.addColorStop(0.18, 'rgba(255,246,212,.13)')
  fade.addColorStop(0.59, 'rgba(255,246,212,.069)')
  fade.addColorStop(1, 'rgba(255,246,212,0)')
  c.fillStyle = fade
  for (let i = 0; i < 256; i++) {
    c.globalAlpha = Math.min(1, i / 36, (255 - i) / 36)
      * (0.88 + rand() * 0.12) * (0.8 + 0.2 * Math.cos(i / 14))
    c.fillRect(i, 0, 1, 128)
  }
  const map = new T.CanvasTexture(c.canvas)
  const positions: number[] = [], uv: number[] = []
  for (const x of [-7.2, 0, 7.2, 14.4]) for (const z of [-11.3, -1.4, 5.3, 13.5]) {
    const w = x === 0 ? 5.15 : 4.05
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [1, 1], [0, 1], [0, 0]]) {
      const drop = (1 - v) * 10.64
      positions.push(x + (u - .5) * w - drop * 22 / 34, 10.65 - drop, z - drop * 15 / 34)
      uv.push(u, v)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  const mat = new T.MeshBasicMaterial({
    map, color: 0xfff8ed, transparent: true, depthWrite: false, toneMapped: false,
    side: T.DoubleSide, fog: false, blending: T.AdditiveBlending,
  })
  mat.forceSinglePass = true
  scene.add(new T.Mesh(geometry, mat))
}

export function buildHangar(scene: T.Scene) {
  const mobile = matchMedia('(pointer: coarse)').matches
  lighting(scene, mobile)
  scene.add(concreteFloor(mobile))
  const b = new Structure()
  structure(b, mobile)
  storage(b)
  signs(scene, b)
  b.finish(scene)
  if (!mobile) sunbeams(scene)
}
