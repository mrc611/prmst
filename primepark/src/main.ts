import * as T from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { buildHangar } from './hangar'
import { loadCatalog, machines, product } from './catalog'
import './style.css'

const BASE = import.meta.env.BASE_URL
const MODELS = `${BASE}models/`

// Set by hand after visual inspection of each GLB against the hangar bays.
const MODEL_YAW: Record<string, number> = { turn: 0, pro: 0, atc: 0 }

type Machine = (typeof machines)[number]

type Mounted = {
  pivot: T.Group
  size: T.Vector3
  min: T.Vector3
  max: T.Vector3
}

type Runtime = {
  index: number
  machine: Machine
  low?: Mounted
  full?: Mounted & {
    mixer: T.AnimationMixer
    action: T.AnimationAction | null
    clipName: string | null
  }
  fullPromise?: Promise<void>
  failed?: string
  paused: boolean
}

const byId = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E

const canvas = byId<HTMLCanvasElement>('view')
const cover = byId('cover')
const enterButton = byId<HTMLButtonElement>('enter')
const loading = byId('loading')
const loadingLabel = byId('loading-label')
const hud = byId('hud')
const bays = byId('bays')
const card = byId('card')
const cardKicker = byId('card-kicker')
const cardTitle = byId('card-title')
const cardSub = byId('card-sub')
const cardFacts = byId('card-facts')
const cardState = byId('card-state')
const cardCycle = byId<HTMLButtonElement>('card-cycle')
const cardApproach = byId<HTMLButtonElement>('card-approach')
const cardLink = byId<HTMLAnchorElement>('card-link')
const cardClose = byId<HTMLButtonElement>('card-close')
const stickEl = byId('stick')
const stickKnob = byId('stick-knob')
const errorEl = byId('error')

const runtimes: Runtime[] = machines.map((machine, index) => ({ index, machine, paused: false }))

let entered = false
let ready = false
let started = false
let selected = -1
let scene: T.Scene | undefined
let camera: T.PerspectiveCamera | undefined
let renderer: T.WebGLRenderer | undefined
let loader: GLTFLoader | undefined
let ring: T.Mesh | undefined
let ringMaterial: T.MeshBasicMaterial | undefined
let shadowDirty = true
let shadowClock = 0
let lastTime = 0
let shadowsActive = true
let lowQuality = false

const keys = new Set<string>()
const stick = { x: 0, y: 0, pointerId: -1 }
const drag: { pointerId: number; lastX: number; lastY: number; moved: number; type: string } = {
  pointerId: -1, lastX: 0, lastY: 0, moved: 0, type: '',
}
const player = { x: 0, z: 10.2, yaw: 0, pitch: -0.04, vx: 0, vz: 0, stride: 0, moving: 0 }
const raycaster = new T.Raycaster()

function setLoading(text: string) {
  loadingLabel.textContent = text
}

function showError(message: string) {
  loading.hidden = true
  errorEl.textContent = message
  errorEl.hidden = false
}

function resize() {
  if (!renderer || !camera) return
  const width = window.innerWidth
  const height = window.innerHeight
  renderer.setSize(width, height, false)
  camera.aspect = width / Math.max(height, 1)
  camera.fov = camera.aspect < 0.8 ? 78 : 65
  camera.updateProjectionMatrix()
}

function prepareObject(root: T.Object3D, preview = false) {
  root.traverse((object) => {
    if (!(object instanceof T.Mesh)) return
    object.castShadow = true
    object.receiveShadow = true
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      if (!material) continue
      if (material.transparent) {
        material.depthWrite = false
        material.side = T.DoubleSide
      }
      // gltfpack's preview drops PBR textures; give the VMC shell a machined
      // aluminium tone instead of the glTF default white.
      if (preview && material instanceof T.MeshStandardMaterial) {
        if (material.name === 'Aluminum') {
          material.color.setHex(0x77848d)
          material.metalness = 0.35
          material.roughness = 0.42
        } else if (material.name === 'Plate' || material.name === 'SlideL') {
          material.color.setHex(0x9ba6ae)
          material.metalness = 0.42
          material.roughness = 0.42
        }
      }
    }
  })
}

function disposeObject(root: T.Object3D) {
  root.traverse((object) => {
    if (!(object instanceof T.Mesh)) return
    object.geometry.dispose()
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) material?.dispose()
  })
}

function mountModel(index: number, root: T.Object3D): Mounted {
  if (!scene) throw new Error('Scene is not ready')
  const machine = machines[index]
  const pivot = new T.Group()
  pivot.name = `machine-${machine.id}`
  pivot.userData.machineIndex = index
  pivot.add(root)
  root.rotation.y += MODEL_YAW[machine.id] ?? 0
  pivot.updateMatrixWorld(true)
  const box = new T.Box3().setFromObject(pivot)
  const center = box.getCenter(new T.Vector3())
  pivot.position.set(machine.x - center.x, -box.min.y, machine.z - center.z)
  pivot.updateMatrixWorld(true)
  const finalBox = new T.Box3().setFromObject(pivot)
  scene.add(pivot)
  return {
    pivot,
    size: box.getSize(new T.Vector3()),
    min: finalBox.min.clone(),
    max: finalBox.max.clone(),
  }
}

function buildBays() {
  bays.replaceChildren()
  runtimes.forEach((runtime, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'bay'
    button.dataset.index = String(index)
    const num = document.createElement('span')
    num.className = 'bay__num'
    num.textContent = String(index + 1).padStart(2, '0')
    const text = document.createElement('span')
    text.className = 'bay__text'
    const strong = document.createElement('strong')
    strong.textContent = runtime.machine.name
    const small = document.createElement('small')
    small.textContent = runtime.machine.subtitle
    text.append(strong, small)
    const dot = document.createElement('span')
    dot.className = 'bay__dot'
    dot.setAttribute('aria-hidden', 'true')
    button.append(num, text, dot)
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      selectMachine(index)
    })
    bays.append(button)
  })
}

function updateBaysState() {
  for (const runtime of runtimes) {
    const button = bays.querySelector<HTMLButtonElement>(`.bay[data-index="${runtime.index}"]`)
    if (!button) continue
    button.classList.toggle('is-active', runtime.index === selected)
    const dot = button.querySelector('.bay__dot')
    dot?.classList.toggle('is-full', Boolean(runtime.full))
  }
}

function selectMachine(index: number) {
  if (index < 0 || index >= runtimes.length) return
  selected = index
  const runtime = runtimes[index]
  if (ring) {
    ring.visible = true
    ring.position.set(runtime.machine.x, 0.03, runtime.machine.z)
    ring.scale.setScalar(Math.max(runtime.machine.width, runtime.machine.depth) / 2 + 0.52)
  }
  renderCard(runtime)
  card.hidden = false
  updateBaysState()
  void ensureFull(index)
}

function closeCard() {
  selected = -1
  card.hidden = true
  if (ring) ring.visible = false
  updateBaysState()
}

function renderCard(runtime: Runtime) {
  const info = product(runtime.index)
  cardKicker.textContent = `Станок ${String(runtime.index + 1).padStart(2, '0')} · ${
    runtime.full ? (runtime.paused ? 'цикл на паузе' : 'полный 3D-цикл') : 'облегчённый просмотр'
  }`
  cardTitle.textContent = runtime.machine.name
  cardSub.textContent = runtime.machine.subtitle

  cardFacts.replaceChildren()
  const facts = info.facts.slice(0, 3)
  const rows = facts.length
    ? facts
    : [['Зона в цехе', `${runtime.machine.width} × ${runtime.machine.depth} м`] as [string, string]]
  for (const [key, value] of rows) {
    const row = document.createElement('div')
    const dt = document.createElement('dt')
    dt.textContent = key
    const dd = document.createElement('dd')
    dd.textContent = value
    row.append(dt, dd)
    cardFacts.append(row)
  }

  if (runtime.failed) {
    cardState.textContent = runtime.failed
  } else if (runtime.full) {
    const clip = runtime.full.clipName ? ` · анимация «${runtime.full.clipName}»` : ' · без анимации'
    cardState.textContent = `Полная 3D-модель загружена${clip}.`
  } else if (runtime.fullPromise) {
    cardState.textContent = 'Загружается полная 3D-модель…'
  } else {
    cardState.textContent = 'Показана облегчённая версия.'
  }

  const action = runtime.full?.action
  cardCycle.hidden = !action
  cardCycle.textContent = runtime.paused ? 'Запустить цикл' : 'Пауза цикла'
  cardLink.href = info.link
  cardLink.textContent = info.title
}

function ensureFull(index: number) {
  const runtime = runtimes[index]
  if (runtime.full) return Promise.resolve()
  if (runtime.fullPromise) return runtime.fullPromise
  if (!loader) return Promise.resolve()

  runtime.failed = undefined
  runtime.fullPromise = (async () => {
    try {
      const gltf = await loader.loadAsync(`${MODELS}${runtime.machine.id}.glb`)
      prepareObject(gltf.scene)
      const mounted = mountModel(index, gltf.scene)
      if (runtime.low) {
        scene?.remove(runtime.low.pivot)
        disposeObject(runtime.low.pivot)
        runtime.low = undefined
      }
      const clip = gltf.animations[0] ?? null
      const mixer = new T.AnimationMixer(gltf.scene)
      let action: T.AnimationAction | null = null
      if (clip) {
        action = mixer.clipAction(clip)
        action.setLoop(T.LoopRepeat, Infinity)
        action.clampWhenFinished = false
        action.play()
      }
      runtime.paused = !action
      runtime.full = {
        ...mounted,
        mixer,
        action,
        clipName: clip?.name ?? null,
      }
      shadowDirty = true
      updateBaysState()
    } catch (error) {
      console.error(`Не удалось загрузить полную модель ${runtime.machine.id}`, error)
      runtime.failed = 'Не удалось загрузить полную 3D-модель.'
    } finally {
      runtime.fullPromise = undefined
    }
    if (selected === index) renderCard(runtime)
  })()

  if (selected === index) renderCard(runtime)
  return runtime.fullPromise
}

function selectAt(clientX: number, clientY: number) {
  if (!scene || !camera) return
  const rect = canvas.getBoundingClientRect()
  const ndc = new T.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  )
  raycaster.setFromCamera(ndc, camera)
  const roots = runtimes.flatMap((runtime) => {
    const pivot = runtime.full?.pivot ?? runtime.low?.pivot
    return pivot ? [pivot] : []
  })
  if (!roots.length) return
  const hits = raycaster.intersectObjects(roots, true)
  for (const hit of hits) {
    let object: T.Object3D | null = hit.object
    while (object) {
      if (typeof object.userData.machineIndex === 'number') {
        selectMachine(object.userData.machineIndex)
        return
      }
      object = object.parent
    }
  }
}

function requestLock() {
  if (matchMedia('(pointer: coarse)').matches) return
  if (document.pointerLockElement === canvas) return
  try {
    const result = canvas.requestPointerLock() as unknown as Promise<void> | undefined
    void result?.catch?.(() => undefined)
  } catch {
    // Pointer lock can be unavailable in embeds and automated browsers.
  }
}

function approachMachine(index: number) {
  const machine = machines[index]
  const targetZ = Math.min(16.2, machine.z + machine.depth / 2 + 3.15)
  player.x = machine.x
  player.z = targetZ
  player.yaw = 0
  player.pitch = -0.06
  player.vx = 0
  player.vz = 0
}

function blocked(x: number, z: number) {
  const radius = 0.42
  if (x < -16.8 + radius || x > 16.8 - radius) return true
  if (z < -9.35 + radius || z > 16.4 - radius) return true
  for (const machine of machines) {
    const halfW = machine.width / 2 + 0.38 + radius
    const halfD = machine.depth / 2 + 0.38 + radius
    if (Math.abs(x - machine.x) < halfW && Math.abs(z - machine.z) < halfD) return true
  }
  return false
}

function updatePlayer(dt: number) {
  let forward = 0
  let right = 0
  if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1
  if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1
  if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1
  if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1
  forward += -stick.y
  right += stick.x
  const length = Math.hypot(forward, right)
  if (length > 1) {
    forward /= length
    right /= length
  } else if (length < 0.12) {
    forward = 0
    right = 0
  }
  const running = keys.has('ShiftLeft') || keys.has('ShiftRight')
  const speed = running ? 4.2 : 2.55
  const sin = Math.sin(player.yaw)
  const cos = Math.cos(player.yaw)
  const targetVx = (-sin * forward + cos * right) * speed
  const targetVz = (-cos * forward - sin * right) * speed
  const blend = 1 - Math.exp(-dt * (forward || right ? 12 : 16))
  player.vx += (targetVx - player.vx) * blend
  player.vz += (targetVz - player.vz) * blend
  if (Math.hypot(player.vx, player.vz) < 0.02) {
    player.vx = 0
    player.vz = 0
  }
  const nextX = player.x + player.vx * dt
  if (!blocked(nextX, player.z)) player.x = nextX
  else player.vx = 0
  const nextZ = player.z + player.vz * dt
  if (!blocked(player.x, nextZ)) player.z = nextZ
  else player.vz = 0
  const speedNow = Math.hypot(player.vx, player.vz)
  player.moving += (Math.min(1, speedNow / 2.2) - player.moving) * (1 - Math.exp(-dt * 10))
  player.stride += speedNow * dt
}

function updateCamera() {
  if (!camera) return
  const bob = Math.sin(player.stride * 3.6) * 0.017 * player.moving
  const sway = Math.cos(player.stride * 1.8) * 0.011 * player.moving
  camera.position.set(player.x + sway, 1.68 + bob, player.z)
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ')
}

function frame(now: number) {
  requestAnimationFrame(frame)
  if (!started || !renderer || !scene || !camera) return
  const dt = lastTime ? Math.min(0.05, Math.max(0, (now - lastTime) / 1000)) : 0.016
  lastTime = now
  if (document.hidden) return
  updatePlayer(dt)
  let animating = false
  for (const runtime of runtimes) {
    if (runtime.full && !runtime.paused) {
      runtime.full.mixer.update(dt)
      animating = true
    }
  }
  if (shadowsActive && animating && now - shadowClock > 140) {
    renderer.shadowMap.needsUpdate = true
    shadowClock = now
  }
  if (shadowsActive && shadowDirty) {
    renderer.shadowMap.needsUpdate = true
    shadowDirty = false
  }
  if (ring?.visible && ringMaterial) {
    ringMaterial.opacity = 0.58 + Math.sin(now * 0.004) * 0.18
  }
  updateCamera()
  renderer.render(scene, camera)
}

function bindControls() {
  window.addEventListener('keydown', (event) => {
    if (!entered) return
    keys.add(event.code)
    if (event.code === 'KeyE' && !event.repeat && document.pointerLockElement === canvas) {
      selectAt(window.innerWidth / 2, window.innerHeight / 2)
    }
    if (event.code === 'Escape' && selected >= 0) closeCard()
  })
  window.addEventListener('keyup', (event) => keys.delete(event.code))
  window.addEventListener('blur', () => keys.clear())

  document.addEventListener('pointerlockchange', () => {
    document.body.classList.toggle('is-locked', document.pointerLockElement === canvas)
  })
  document.addEventListener('mousemove', (event) => {
    if (document.pointerLockElement !== canvas) return
    player.yaw -= event.movementX * 0.0022
    player.pitch = T.MathUtils.clamp(player.pitch - event.movementY * 0.0022, -1.05, 1.0)
  })
  canvas.addEventListener('mousedown', (event) => {
    if (document.pointerLockElement === canvas && event.button === 0) {
      selectAt(window.innerWidth / 2, window.innerHeight / 2)
    }
  })

  canvas.addEventListener('pointerdown', (event) => {
    if (!entered || document.pointerLockElement === canvas) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    drag.pointerId = event.pointerId
    drag.lastX = event.clientX
    drag.lastY = event.clientY
    drag.moved = 0
    drag.type = event.pointerType
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', (event) => {
    if (drag.pointerId !== event.pointerId || document.pointerLockElement === canvas) return
    const dx = event.clientX - drag.lastX
    const dy = event.clientY - drag.lastY
    drag.lastX = event.clientX
    drag.lastY = event.clientY
    drag.moved += Math.abs(dx) + Math.abs(dy)
    if (drag.moved > 5) {
      const sensitivity = drag.type === 'touch' ? 0.0042 : 0.003
      player.yaw -= dx * sensitivity
      player.pitch = T.MathUtils.clamp(player.pitch - dy * sensitivity, -1.05, 1.0)
    }
  })
  const endDrag = (event: PointerEvent) => {
    if (drag.pointerId !== event.pointerId) return
    const moved = drag.moved
    const type = drag.type
    drag.pointerId = -1
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
    if (event.type === 'pointerup' && moved <= 8) {
      selectAt(event.clientX, event.clientY)
      if (type === 'mouse') requestLock()
    }
  }
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)

  const resetStick = () => {
    stick.pointerId = -1
    stick.x = 0
    stick.y = 0
    stickKnob.style.transform = 'translate(0px, 0px)'
  }
  const moveStick = (event: PointerEvent) => {
    const rect = stickEl.getBoundingClientRect()
    const max = rect.width * 0.34
    let dx = event.clientX - (rect.left + rect.width / 2)
    let dy = event.clientY - (rect.top + rect.height / 2)
    const length = Math.hypot(dx, dy)
    if (length > max) {
      dx = (dx / length) * max
      dy = (dy / length) * max
    }
    stick.x = dx / max
    stick.y = dy / max
    stickKnob.style.transform = `translate(${dx}px, ${dy}px)`
  }
  stickEl.addEventListener('pointerdown', (event) => {
    if (!entered) return
    event.preventDefault()
    event.stopPropagation()
    stick.pointerId = event.pointerId
    stickEl.setPointerCapture(event.pointerId)
    moveStick(event)
  })
  stickEl.addEventListener('pointermove', (event) => {
    if (stick.pointerId !== event.pointerId) return
    event.stopPropagation()
    moveStick(event)
  })
  stickEl.addEventListener('pointerup', resetStick)
  stickEl.addEventListener('pointercancel', resetStick)

  cardClose.addEventListener('click', closeCard)
  cardCycle.addEventListener('click', () => {
    if (selected < 0) return
    const runtime = runtimes[selected]
    if (!runtime.full?.action) return
    runtime.paused = !runtime.paused
    runtime.full.action.paused = runtime.paused
    renderCard(runtime)
  })
  cardApproach.addEventListener('click', () => {
    if (selected >= 0) approachMachine(selected)
  })
  window.addEventListener('resize', resize)
}

async function start() {
  if (!document.createElement('canvas').getContext('webgl2')) {
    throw new Error('Не удалось запустить 3D. Нужен браузер с поддержкой WebGL 2.')
  }
  setLoading('Подготовка цеха…')
  const mobile = matchMedia('(pointer: coarse)').matches
  const quality = new URLSearchParams(location.search).get('quality')
  renderer = new T.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' })
  const gl = renderer.getContext()
  const gpuInfo = gl.getExtension('WEBGL_debug_renderer_info')
  const rendererName = gpuInfo ? String(gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL)) : ''
  const software = /swiftshader|llvmpipe|softpipe|software|swangle/i.test(rendererName)
  lowQuality = quality === 'low' || (quality !== 'high' && software)
  shadowsActive = !lowQuality
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowQuality ? 1 : mobile ? 1.35 : 1.65))
  renderer.shadowMap.enabled = shadowsActive
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = shadowsActive
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.06

  scene = new T.Scene()
  camera = new T.PerspectiveCamera(65, 1, 0.05, 260)
  camera.rotation.order = 'YXZ'
  scene.add(camera)
  buildHangar(scene)

  const pmrem = new T.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const env = pmrem.fromScene(room, 0.04)
  scene.environment = env.texture
  scene.environmentIntensity = 0.52
  pmrem.dispose()
  room.dispose?.()

  ringMaterial = new T.MeshBasicMaterial({
    color: 0xf57924,
    transparent: true,
    opacity: 0.68,
    side: T.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  })
  ring = new T.Mesh(new T.RingGeometry(0.955, 1, 96), ringMaterial)
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.03
  ring.visible = false
  ring.renderOrder = 2
  scene.add(ring)

  resize()
  if (window.innerWidth / window.innerHeight < 0.8) player.z = 14.6

  loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  started = true
  requestAnimationFrame(frame)

  buildBays()
  updateBaysState()

  let loadedCount = 0
  setLoading(`Загрузка станков 0 / ${machines.length}…`)
  const loadLow = machines.map(async (machine, index) => {
    try {
      const gltf = await loader!.loadAsync(`${MODELS}${machine.id}-low.glb`)
      prepareObject(gltf.scene, true)
      runtimes[index].low = mountModel(index, gltf.scene)
      shadowDirty = true
    } catch (error) {
      console.error(`Не удалось загрузить облегчённую модель ${machine.id}`, error)
      throw new Error(`Не удалось загрузить 3D-модель «${machine.name}». Проверьте файлы в public/models.`)
    } finally {
      loadedCount += 1
      setLoading(`Загрузка станков ${Math.min(loadedCount, machines.length)} / ${machines.length}…`)
    }
  })
  const loadInfo = loadCatalog().catch((error) => {
    console.warn('Каталог /store/catalog.json недоступен, карточки без характеристик', error)
  })

  await Promise.all([Promise.all(loadLow), loadInfo])

  loading.hidden = true
  hud.hidden = false
  cover.classList.add('is-leaving')
  window.setTimeout(() => {
    cover.hidden = true
  }, 460)
  ready = true
  updateBaysState()
  // Deep link: ?machine=0..2 opens the matching bay card after entry.
  const requestedParam = new URLSearchParams(location.search).get('machine')
  if (requestedParam !== null) {
    const requested = Number(requestedParam)
    if (Number.isInteger(requested) && requested >= 0 && requested < machines.length) selectMachine(requested)
  }
}

function diagnostics() {
  return {
    get ready() {
      return ready
    },
    get scene() {
      return scene
    },
    get camera() {
      return camera
    },
    get renderer() {
      return renderer
    },
    get selected() {
      return selected
    },
    get paused() {
      return selected >= 0 ? runtimes[selected].paused : null
    },
    get animationTime() {
      const action = selected >= 0 ? runtimes[selected].full?.action : null
      return action ? action.time : null
    },
    get loadedLow() {
      return runtimes.filter((runtime) => runtime.low || runtime.full).length
    },
    get loadedFull() {
      return runtimes.filter((runtime) => runtime.full).length
    },
    get machines() {
      return runtimes.map((runtime) => ({
        id: runtime.machine.id,
        index: runtime.index,
        x: runtime.machine.x,
        z: runtime.machine.z,
        low: runtime.low ? {
          min: runtime.low.min.toArray(),
          max: runtime.low.max.toArray(),
          size: runtime.low.size.toArray(),
        } : null,
        full: runtime.full ? {
          min: runtime.full.min.toArray(),
          max: runtime.full.max.toArray(),
          size: runtime.full.size.toArray(),
          clip: runtime.full.clipName,
        } : null,
      }))
    },
    select: selectMachine,
    close: closeCard,
    approach: approachMachine,
    selectAt,
    blocked,
    get quality() {
      return lowQuality ? 'low' : 'high'
    },
    get player() {
      return { x: player.x, z: player.z, yaw: player.yaw, pitch: player.pitch }
    },
  }
}

;(window as unknown as { primepark?: ReturnType<typeof diagnostics> }).primepark = diagnostics()

enterButton.addEventListener('click', () => {
  if (entered) return
  entered = true
  enterButton.disabled = true
  loading.hidden = false
  setLoading('Подготовка цеха…')
  bindControls()
  void start().catch((error: unknown) => {
    console.error(error)
    const message = error instanceof Error ? error.message : 'Не удалось запустить 3D.'
    showError(message)
  })
})
