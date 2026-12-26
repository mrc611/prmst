// Run against the built HTML in Chrome. No broker, external network or physical mic.
const { chromium } = require("playwright");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const html = readFileSync("dist/index.html", "utf8");
const button = (p, name) => p.getByRole("button", { name, exact: true });
const state = p => p.evaluate(() => {
  const world = window.__snowfall3d;
  const stats = world.collectStats();
  return {
    team: stats.team, score: stats.teams, round: world.battle?.id,
    plan: world.battle?.layout, z: world.local.z, tool: world.tool,
    labels: world.players.some(actor => actor.rig.labelSprite?.visible),
    skin: world.remotes()[0]?.suit, visible: world.local.rig.root.visible,
  };
});

async function run() {
  const browser = await chromium.launch({ channel: "chrome", args: [
    "--enable-unsafe-swiftshader", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
  ] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: {width: 375, height: 812}, isMobile: true, hasTouch: true });
    await ctx.route("**/*", r => r.request().isNavigationRequest()
      ? r.fulfill({ contentType: "text/html", body: html }) : r.abort());
    await ctx.routeWebSocket("**/*", () => {});
    await ctx.addInitScript(() => {
      window.connections = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config) {
          super({...config, iceServers: []});
          window.connections.push(this);
        }
      };
    });
    async function open(query = "") {
      const p = await ctx.newPage();
      p.on("pageerror", e => errors.push(e.message));
      await p.goto("http://localhost/" + query);
      await p.waitForFunction(() => window.__snowfall3d);
      return p;
    }
    const host = await open();
    await host.locator(".base-button").tap();
    await button(host, "Автозастройка").tap();
    await button(host, "Сохранить и выбрать базу 1").tap();
    const plan = await host.evaluate(() => JSON.parse(localStorage.getItem("prime-snow:bases:1")).slots[0]);
    await host.reload();
    await host.waitForFunction(() => window.__snowfall3d?.basePlan.length === 36);
    await host.locator(".fight-button").tap();
    await host.waitForSelector(".match-board");
    assert((await state(host)).labels);
    await button(host, "Снежок (зажать)").tap();
    assert(await host.evaluate(() => window.__snowfall3d.ballSeq > 0));
    await button(host, "Выйти").tap();
    await host.waitForSelector(".base-button");
    assert(await host.evaluate(() => window.__snowfall3d.structures.aliveCount() === 4));
    await button(host, "Комната").tap();
    await button(host, "Новый скин").tap();
    await host.locator(".outfit input").fill("Рысь");
    await button(host, "Создать комнату").tap();
    await button(host, "К игре").tap();
    const query = new URL(host.url()).search;
    async function join(nick) {
      const p = await open(query);
      await p.locator(".outfit input").fill(nick);
      assert(await p.evaluate(() => !window.__snowfall3d.netId));
      await button(p, "Войти").tap();
      return p;
    }
    const guest = await join("Волк");
    await guest.waitForFunction(() => window.__snowfall3d.remotes()[0]?.suit > 5);
    await host.waitForFunction(() => window.__snowfall3d.remotes().length === 1);
    for (const p of [host, guest]) await button(p, "Голосовой чат").tap();
    await guest.waitForFunction(async () => {
      for (const pc of window.connections) for (const stat of (await pc.getStats()).values()) {
        if (stat.type === "inbound-rtp" && stat.kind === "audio" && stat.bytesReceived > 0) return true;
      }
      return false;
    });
    await host.locator(".fight-button").tap();
    await guest.waitForSelector(".match-board");
    const a = await state(host), b = await state(guest);
    assert(a.round && a.round === b.round && a.team !== b.team && a.z === -b.z);
    assert(a.plan === plan && b.plan === plan && !b.labels && !b.visible);
    await guest.keyboard.press("4");
    assert.equal((await state(guest)).tool, "ball");
    await host.evaluate(() => {
      const w = window.__snowfall3d;
      const blocks = w.structures.blocks, half = blocks.length / 2;
      if (!blocks.slice(0, half).every((b, i) => {
        const mirror = blocks[i + half];
        return Math.abs(b.x+mirror.x) + Math.abs(b.z+mirror.z) + Math.abs(b.y-mirror.y) < 1e-4;
      })) throw Error("Unbalanced base");
      w.roundScore = 2;
      w.points.set(w.netId, 2);
      w.sendState();
      w.sendNet({t:"hitp", round:w.battle.id, to:w.battle.roster[1], head:true, imp:61, dx:1, dz:0});
    });
    await guest.waitForFunction(() => document.querySelector(".snow-impact").dataset.head === "true"
      && window.__snowfall3d.collectStats().teams[0] === 2);
    await button(host, "Голосовой чат").tap();
    await guest.waitForFunction(() => document.querySelector(".mic").textContent === "0");
    const late = await join("Гость");
    await late.waitForSelector(".match-board");
    const c = await state(late);
    assert(c.round === a.round && c.team === a.team && c.plan === plan);
    await host.evaluate(() => {
      const w = window.__snowfall3d;
      w.sendNet({t:"hitp", round:w.battle.id, to:w.battle.roster[2], head:true, imp:61, dx:1, dz:0});
    });
    await late.waitForTimeout(500);
    assert(await late.evaluate(() => !document.querySelector(".snow-impact").dataset.head));
    await late.close();
    await Promise.all([host, guest].map(p => p.evaluate(() => { window.__snowfall3d.battle.ends = performance.now()-1; })));
    for (const p of [host, guest]) await p.waitForFunction(() => {
      const w = window.__snowfall3d;
      return !w.fpsView && w.local.rig.root.visible && w.result.includes("Искра");
    });
    assert.deepEqual(errors, []);
    console.log("PASS · templates, PvE, skins, audio, mirrored arena, teams, hits, late join, round end");
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
