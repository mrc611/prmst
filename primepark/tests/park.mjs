// End-to-end smoke test for the local Праймпарк hangar viewer.
// Starts Vite itself, opens headless Chrome via playwright-core and checks:
//  - no .glb or catalog traffic before the explicit entry click
//  - three *-low.glb previews load after entry, aligned to their bays
//  - walking works and collisions cover benches, barriers and walls
//  - selecting a machine loads only its full GLB, replaces the preview,
//    starts the AnimationMixer cycle and allows pausing/resuming it
//  - 375 / 768 / 1440 viewports render the entry screen and HUD without overflow
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = process.env.PARK_SHOTS || ''

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) throw new Error('Chrome/Chromium not found; set CHROME_PATH')
  return found
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

async function shot(page, name) {
  if (!shotsDir) return
  fs.mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`), timeout: 120000 })
}

function watch(page, bucket) {
  page.on('request', (request) => {
    const url = request.url()
    if (url.endsWith('.glb')) bucket.glb.push(path.basename(new URL(url).pathname))
    if (url.includes('/store/catalog.json')) bucket.catalog.push(url)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') bucket.errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => bucket.errors.push(`pageerror: ${error.message}`))
}

function near(value, target, tolerance, label) {
  assert(Math.abs(value - target) <= tolerance, `${label}: ${value} vs ${target} ±${tolerance}`)
}

async function checkPreviewGeometry(page, label) {
  const machines = await page.evaluate(() => window.primepark.machines)
  assert(machines.length === 3, `${label}: expected 3 machines`)
  const catalog = [
    { id: 'turn', x: -7, z: -3, width: 2.91, depth: 1.9, height: 1.98 },
    { id: 'pro', x: 0, z: -3, width: 3.8, depth: 3.72, height: 3.18 },
    { id: 'atc', x: 7, z: -3, width: 3.8, depth: 3.72, height: 3.18 },
  ]
  machines.forEach((machine, index) => {
    const spec = catalog[index]
    assert(machine.id === spec.id, `${label}: machine ${index} id ${machine.id}`)
    assert(machine.low, `${label}: low model ${spec.id} missing`)
    const { min, max, size } = machine.low
    near(min[1], 0, 0.02, `${label}: ${spec.id} floor y`)
    near((min[0] + max[0]) / 2, spec.x, 0.03, `${label}: ${spec.id} center x`)
    near((min[2] + max[2]) / 2, spec.z, 0.03, `${label}: ${spec.id} center z`)
    near(size[0], spec.width, spec.width * 0.22, `${label}: ${spec.id} width`)
    near(size[1], spec.height, spec.height * 0.18, `${label}: ${spec.id} height`)
    assert(size[2] > spec.depth * 0.7 && size[2] < spec.depth * 1.15, `${label}: ${spec.id} depth ${size[2]}`)
  })
}

async function run() {
  const port = await freePort()
  const server = await createServer({
    root,
    logLevel: 'error',
    server: { host: '127.0.0.1', port, strictPort: true },
  })
  await server.listen()
  const url = `http://127.0.0.1:${port}/primepark/`
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const results = []
  try {
    // Desktop 1440 — full scenario.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
      const page = await context.newPage()
      page.setDefaultTimeout(120000)
      const bucket = { glb: [], catalog: [], errors: [] }
      watch(page, bucket)

      await page.goto(url, { waitUntil: 'networkidle' })
      await page.evaluate(() => document.fonts.ready)
      assert(await page.isVisible('#cover'), 'cover should be visible before entry')
      assert(await page.isVisible('#enter'), 'enter button should be visible')
      assert(await page.evaluate(() => !window.primepark.ready), 'viewer must not be ready before entry')
      assert(bucket.glb.length === 0, `GLB requested before entry: ${bucket.glb.join(', ')}`)
      assert(bucket.catalog.length === 0, 'catalog requested before entry')
      await shot(page, '01-cover-1440')

      await page.click('#enter')
      await page.waitForFunction(() => window.primepark?.ready === true, null, { timeout: 120000 })
      const lowRequests = [...bucket.glb].sort()
      assert(
        JSON.stringify(lowRequests) === JSON.stringify(['atc-low.glb', 'pro-low.glb', 'turn-low.glb']),
        `after entry expected three low GLBs, got ${lowRequests.join(', ')}`,
      )
      assert(bucket.catalog.length === 1, 'catalog should be requested once after entry')
      const afterEnter = await page.evaluate(() => ({
        low: window.primepark.loadedLow,
        full: window.primepark.loadedFull,
        fps: window.primepark.quality,
      }))
      assert(afterEnter.low === 3 && afterEnter.full === 0, 'three previews only after entry')
      await checkPreviewGeometry(page, 'desktop')
      await shot(page, '02-entered-1440')

      // Walking W and collision probes.
      const before = await page.evaluate(() => window.primepark.player)
      await page.keyboard.down('KeyW')
      try {
        await page.waitForFunction(
          (z) => window.primepark.player.z < z - 0.25,
          before.z,
          { timeout: 30000 },
        )
      } finally {
        await page.keyboard.up('KeyW')
      }
      const after = await page.evaluate(() => window.primepark.player)
      assert(after.z < before.z - 0.2, `W should walk forward: ${before.z} → ${after.z}`)
      const collisions = await page.evaluate(() => {
        const p = window.primepark
        return {
          turn: p.blocked(-7, -3),
          pro: p.blocked(0, -3),
          atc: p.blocked(7, -3),
          center: p.blocked(0, 8),
          barrier: p.blocked(0, -9.8),
          wall: p.blocked(17.2, 10),
        }
      })
      assert(collisions.turn && collisions.pro && collisions.atc, 'machines must be solid')
      assert(collisions.barrier && collisions.wall, 'barrier and walls must block movement')
      assert(!collisions.center, 'walkable floor must stay free')

      // Selecting one bay loads only its full GLB.
      await page.click('.bay[data-index="1"]')
      await page.waitForFunction(
        () => window.primepark.selected === 1 && window.primepark.loadedFull === 1,
        null,
        { timeout: 120000 },
      )
      const fullRequests = bucket.glb.filter((name) => !name.endsWith('-low.glb'))
      assert(JSON.stringify(fullRequests) === JSON.stringify(['pro.glb']), `only pro.glb should load, got ${fullRequests.join(', ')}`)
      assert(bucket.glb.length === 4, 'full load must request exactly one GLB')
      const selected = await page.evaluate(() => {
        const p = window.primepark
        return {
          machines: p.machines,
          selected: p.selected,
          title: document.querySelector('#card-title')?.textContent,
          facts: document.querySelectorAll('#card-facts div').length,
          link: document.querySelector('#card-link')?.getAttribute('href'),
          clip: p.machines[1].full?.clip,
        }
      })
      assert(selected.selected === 1, 'pro bay should be selected')
      assert(selected.machines[1].low === null && selected.machines[1].full, 'preview must be replaced by full model')
      assert(selected.machines[0].low && selected.machines[2].low, 'other previews stay mounted')
      const box = selected.machines[1].full
      near(box.min[1], 0, 0.02, 'full pro floor y')
      near((box.min[0] + box.max[0]) / 2, 0, 0.03, 'full pro center x')
      near((box.min[2] + box.max[2]) / 2, -3, 0.03, 'full pro center z')
      near(box.size[0], 3.8, 0.45, 'full pro width')
      near(box.size[1], 3.18, 0.35, 'full pro height')
      assert(typeof selected.clip === 'string' && selected.clip.length > 0, 'full pro should carry an animation clip')
      assert(selected.title === 'VMC 1160 Pro', `card title is ${selected.title}`)
      assert(selected.facts >= 1, 'card should show product facts or bay fallback')
      assert(selected.link === '/store/#product/ps-004-01', `catalog link is ${selected.link}`)
      await shot(page, '03-pro-full-1440')

      const t1 = await page.evaluate(() => window.primepark.animationTime)
      assert(typeof t1 === 'number', 'animationTime should be available')
      await page.waitForFunction((t) => window.primepark.animationTime > t + 0.04, t1, { timeout: 60000 })

      await page.click('#card-cycle')
      const paused = await page.evaluate(() => ({
        paused: window.primepark.paused,
        time: window.primepark.animationTime,
        label: document.querySelector('#card-cycle')?.textContent,
      }))
      assert(paused.paused === true, 'cycle pause should engage')
      assert(paused.label?.includes('Запустить'), `pause button label is ${paused.label}`)
      await page.waitForTimeout(500)
      const pausedAgain = await page.evaluate(() => ({ paused: window.primepark.paused, time: window.primepark.animationTime }))
      assert(pausedAgain.paused === true, 'cycle should stay paused')
      assert(Math.abs(pausedAgain.time - paused.time) < 0.002, 'paused animation time must not advance')

      await page.click('#card-cycle')
      await page.waitForFunction((t) => window.primepark.paused === false && window.primepark.animationTime > t + 0.02, paused.time, { timeout: 60000 })
      assert((await page.locator('#card-cycle').textContent())?.includes('Пауза'), 'resume button label')

      await page.click('#card-approach')
      await page.waitForFunction(() => Math.abs(window.primepark.player.z - 2.01) < 0.05, null, { timeout: 15000 })
      await page.click('#card-close')
      assert(await page.evaluate(() => window.primepark.selected === -1 && document.querySelector('#card').hidden), 'close button hides card')

      assert(bucket.errors.length === 0, `console errors: ${bucket.errors.join(' | ')}`)
      results.push('desktop 1440: entry gate, 3 previews, full pro, animation pause/resume, walking, collisions')
      await context.close()
    }

    // 768 and 375 — entry gate, previews, HUD layout and touch joystick.
    for (const [width, height] of [[768, 1024], [375, 812]]) {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(120000)
      const bucket = { glb: [], catalog: [], errors: [] }
      watch(page, bucket)
      await page.goto(url, { waitUntil: 'networkidle' })
      await page.evaluate(() => document.fonts.ready)
      const enterBox = await page.locator('#enter').boundingBox()
      assert(enterBox && enterBox.y >= 0 && enterBox.y + enterBox.height <= height, `${width}px: enter button outside viewport`)
      assert(bucket.glb.length === 0, `${width}px: GLB requested before entry`)
      await shot(page, `01-cover-${width}`)

      await page.click('#enter')
      await page.waitForFunction(() => window.primepark?.ready === true, null, { timeout: 120000 })
      assert(
        JSON.stringify([...bucket.glb].sort()) === JSON.stringify(['atc-low.glb', 'pro-low.glb', 'turn-low.glb']),
        `${width}px: expected three low GLBs, got ${bucket.glb.join(', ')}`,
      )
      await checkPreviewGeometry(page, `${width}px`)
      const layout = await page.evaluate(() => {
        const stick = document.querySelector('#stick')
        const bay = document.querySelector('.bay')
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          stick: stick ? getComputedStyle(stick).display : 'missing',
          baysVisible: Boolean(document.querySelector('#bays')?.getBoundingClientRect().width),
          bayVisible: Boolean(bay?.getBoundingClientRect().width),
        }
      })
      assert(layout.overflow <= 1, `${width}px: horizontal overflow ${layout.overflow}px`)
      assert(layout.baysVisible && layout.bayVisible, `${width}px: machine selector should be visible`)
      assert(layout.stick !== 'missing' && layout.stick !== 'none', `${width}px: touch joystick should be visible`)
      assert(bucket.errors.length === 0, `${width}px console errors: ${bucket.errors.join(' | ')}`)
      await shot(page, `02-entered-${width}`)
      results.push(`${width}px: entry gate, 3 previews, layout ${layout.overflow}px overflow, joystick`)
      await context.close()
    }

    console.log(`PASS park.mjs\n  ${results.join('\n  ')}`)
  } finally {
    await browser.close()
    await server.close()
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
