import {createRequire} from 'node:module';
import {resolve} from 'node:path';

const root = process.env.STORE_SEO_PPTR_ROOT;
if (!root) throw new Error('Set STORE_SEO_PPTR_ROOT to the temporary Puppeteer install directory');
const require = createRequire(resolve(root, 'package.json'));
const {launch} = require('puppeteer-core');
const origin = new URL(process.env.STORE_SEO_ORIGIN || 'http://127.0.0.1:54313');
const prefix = process.env.STORE_SEO_ROUTE_PREFIX || '/';
if (origin.hostname !== '127.0.0.1' || !['/', '/store/'].includes(prefix)) throw new Error('The scripted interaction suite is for loopback staging only');
const browser = await launch({executablePath: process.env.CHROME_PATH, headless: true});
const runs = {catalog: [], product: []};
const menu = '.nav-menu-btn[aria-label="Меню"]';

async function measure(hash, actions) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  try {
    await page.setViewport({width: 360, height: 640, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true});
    await page.emulateCPUThrottling(4);
    await page.emulateNetworkConditions({latency: 150, download: 1638.4 * 1024 / 8, upload: 675 * 1024 / 8});
    await page.evaluateOnNewDocument(() => {
      const events = [];
      const observer = new PerformanceObserver(list => events.push(...list.getEntries()));
      observer.observe({type: 'event', buffered: true, durationThreshold: 16});
      window.__storeSeoTiming = () => ({
        count: performance.interactionCount,
        media: performance.getEntriesByType('resource').filter(entry => {
          const url = new URL(entry.name);
          return url.origin === location.origin && url.pathname.endsWith('.webp');
        }).map(entry => ({
          url: new URL(entry.name).pathname, initiator: entry.initiatorType,
          start_ms: entry.startTime, response_end_ms: entry.responseEnd,
          status: entry.responseStatus, transfer_bytes: entry.transferSize,
          service_worker: entry.workerStart > 0,
        })),
        events: events.filter(e => e.interactionId).map(e => ({
          id: e.interactionId, start: e.startTime, duration: e.duration,
          input_delay_ms: e.processingStart - e.startTime,
          processing_ms: e.processingEnd - e.processingStart,
          presentation_ms: Math.max(0, e.startTime + e.duration - e.processingEnd),
        })),
      });
    });
    await page.goto(new URL(prefix + hash, origin).href, {waitUntil: 'domcontentloaded', timeout: 90_000});
    await page.waitForSelector('#root:not([inert])', {timeout: 90_000});
    const actionsTaken = [];
    const step = async (selector, expected) => {
      await page.waitForSelector(selector, {visible: true, timeout: 30_000});
      const mark = await page.evaluate(() => performance.now());
      actionsTaken.push({selector, mark});
      await page.tap(selector);
      if (expected) await page.waitForSelector(expected, {visible: true, timeout: 30_000});
      await page.waitForFunction(() => !document.documentElement.dataset.motion, {timeout: 30_000});
    };
    const expectedTaps = await actions(step);
    await page.waitForFunction(expected => performance.interactionCount >= expected, {timeout: 10_000}, expectedTaps);
    const result = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.__storeSeoTiming();
    });
    // Less than 50 interactions: use the slowest group. Event Timing below
    // the observer's 16 ms minimum is represented by the conservative bound.
    const worst = result.events.reduce((max, event) => !max || event.duration > max.duration ? event : max, null);
    const action = worst ? actionsTaken.findLast(item => item.mark <= worst.start)?.selector || null : null;
    const mediaDuringWorst = worst ? result.media.filter(item => item.start_ms <= worst.start + worst.duration && item.response_end_ms >= worst.start) : [];
    return {
      observed_interactions: result.count,
      lab_inp_ms: Math.max(16, worst?.duration || 0),
      worst_action: action, timing: worst,
      media_during_worst: mediaDuringWorst,
    };
  } finally {
    await context.close();
  }
}

try {
  for (let i = 0; i < 5; i++) {
    runs.catalog.push(await measure('#catalog', async tap => {
      await tap(menu, '.nav-menu');
      await tap(menu);
      await tap('.dock-filter', '.dock-filters');
      await tap('.dock-filter');
      await tap('button.nav-cta.nav-catalog', '.dock-lead');
      return 5;
    }));
    runs.product.push(await measure('#product/ps-001-01', async tap => {
      await tap('.product-dock-rail button[aria-pressed="false"]', '.product-overview, .product-pane');
      await tap('.product-dock-rail button[aria-pressed="false"]');
      await tap('button.nav-cta.nav-catalog', '.dock-lead');
      return 3;
    }));
  }
  console.log(JSON.stringify(runs, null, 2));
} finally {
  await browser.close();
}
