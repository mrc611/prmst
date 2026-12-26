import { useCallback, useEffect, useRef, useState } from "react";
import { Sfx } from "../game/audio";
import type { BuildKind, NetMsg, Quality, ToolMode } from "../game/protocol";
import { BUILD_META } from "../game/structures3d";
import { SUITS, randomName, safeSuit, shortId } from "../game/util";
import { World3D, EMOTE_TEXTS, type WorldStats3D } from "../game/world3d";
import { Room, type RoomStatus } from "../net/room";
import { Icon, Modal, type IconName } from "./ui";
import { BaseEditor, OutfitPanel, readPlans } from "./Loadout";
import { TEAM_NAMES } from "../game/arena";
import type { VoiceState } from "../net/voice";
import logo from "../brand/prime.svg?inline";
import "./prime.css";

const STORE_KEY = "snowfall3d:profile:v1";

interface Stored {
  name: string;
  suit: number;
  sound: boolean;
  quality: Quality;
}

interface RoomView {
  code: string;
  role: "host" | "guest";
  status: RoomStatus;
  detail: string;
  connected: number;
  local: boolean;
}

const CODE_RE = /^[A-Z0-9]{4,6}$/;
const QUALITY_LABEL: Record<Quality, string> = { low: "Быстрый", mid: "Баланс", high: "Ультра" };
const QUALITY_HINT: Record<Quality, string> = {
  low: "700 снежинок · без теней",
  mid: "1500 снежинок · 1536 тени",
  high: "3000 снежинок · 2048 тени",
};

const EMOTE_EMOJIS = ["👋", "😂", "🔥", "👍", "😵", "❄️"];

const TOOLS: Array<{ id: ToolMode; label: string; keyHint: string; icon: IconName }> = [
  { id: "ball", label: "Катать", keyHint: "1", icon: "ball" },
  { id: "dig", label: "Копать", keyHint: "2", icon: "shovel" },
  { id: "tunnel", label: "Тоннель", keyHint: "3", icon: "tunnel" },
  { id: "build", label: "Строить", keyHint: "4", icon: "castle" },
  { id: "break", label: "Сломать", keyHint: "5", icon: "burst" },
];

const BUILD_LIST: BuildKind[] = ["wall", "igloo", "tower", "snowman", "bridge", "lantern"];

function loadStored(): Stored {
  const coarse =
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(pointer: coarse)").matches
      : false;
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  const fallbackQuality: Quality = coarse || cores <= 4 ? "low" : "mid";
  const fallback: Stored = {
    name: randomName(),
    suit: Math.floor(Math.random() * SUITS.length),
    sound: true,
    quality: fallbackQuality,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<Stored>;
    return {
      name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 18) : fallback.name,
      suit: typeof p.suit === "number" ? safeSuit(p.suit) : fallback.suit,
      sound: p.sound !== false,
      quality: p.quality === "low" || p.quality === "mid" || p.quality === "high" ? p.quality : fallbackQuality,
    };
  } catch {
    return fallback;
  }
}

function saveStored(s: Stored): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function inviteLink(code: string): string {
  const u = new URL(window.location.href);
  u.searchParams.set("r", code);
  return u.toString();
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fallback */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function roomLine(room: RoomView, peers: number): { text: string; tone: "good" | "warn" | "bad" | "idle" } {
  const others = Math.max(0, peers - 1);
  if (room.status === "error") {
    return { text: room.detail || "Не удалось открыть комнату.", tone: "bad" };
  }
  if (room.role === "host") {
    if (others > 0) return { text: `В игре ${peers}. Снежки, постройки и тоннели общие!`, tone: "good" };
    if (room.status === "connecting") return { text: "Поднимаем 3D-комнату…", tone: "warn" };
    if (room.local) {
      return {
        text: "P2P-сервер не отвечает, но вкладки этого браузера уже видят друг друга.",
        tone: "warn",
      };
    }
    return { text: "Комната открыта. Отправь ссылку другу — он окажется в этой же 3D-долине.", tone: "idle" };
  }
  if (others > 0) return { text: `В игре ${peers}. Можно строить и кидаться снежками!`, tone: "good" };
  if (room.local) return { text: "Вкладки этого браузера слышат друг друга.", tone: "warn" };
  if (room.status === "connecting" || room.status === "waiting") return { text: "Стучимся в комнату, ждём хоста…", tone: "warn" };
  return { text: "Комната молчит. Попроси у друга новую ссылку.", tone: "idle" };
}

function TouchControls({ worldRef, battle }: { battle: boolean; worldRef: React.RefObject<World3D | null> }) {
  const baseRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const onBaseDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onBaseMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.id !== e.pointerId) return;
    const base = baseRef.current;
    if (!base) return;
    const r = base.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dz = e.clientY - (r.top + r.height / 2);
    const d = Math.max(32, Math.hypot(dx, dz));
    const knob = base.firstElementChild as HTMLElement;
    knob.style.transform = `translate(${32 * dx / d}px, ${32 * dz / d}px)`;
    worldRef.current?.setTouchMove(dx / d, dz / d);
  };

  return (
    <>
      <div
        ref={baseRef}
        onPointerDown={onBaseDown}
        onPointerMove={onBaseMove}
        onLostPointerCapture={(e) => {
          (e.currentTarget.firstElementChild as HTMLElement).style.transform = "";
          dragRef.current = null;
          worldRef.current?.setTouchMove(0, 0);
        }}
        className={`joystick ${battle ? "combat" : ""}`}
        aria-label="Джойстик движения"
      >
        <div className="pointer-events-none absolute inset-8 rounded-full border border-white/20 bg-white/15" />
      </div>
      <div className={`touch-actions ${battle ? "combat" : ""}`}>
        <button aria-label="Прыжок" onClick={() => worldRef.current?.jump()}><Icon name="jump"/></button>
        <button aria-label="Рывок" onClick={() => worldRef.current?.dash()}><Icon name="bolt"/></button>
        <button aria-label="Тихий шаг" className="step-button" onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId);
          worldRef.current?.setWalking(true);
        }} onLostPointerCapture={() => worldRef.current?.setWalking(false)}>Шаг</button>
        <button
          type="button"
          aria-label="Снежок (зажать)"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            worldRef.current?.primaryDown();
          }}
          onPointerCancel={() => worldRef.current?.cancelPrimary()}
          onPointerUp={() => worldRef.current?.primaryUp()}
          className="throw-button"
        >
          <Icon name="ball" className="h-5 w-5" />
        </button>
      </div>
    </>
  );
}

export default function Experience() {
  const [boot] = useState<Stored>(loadStored);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<World3D | null>(null);
  const roomRef = useRef<Room | null>(null);
  const sfxRef = useRef<Sfx | null>(null);
  const toastTimer = useRef<number | null>(null);
  const clearTimer = useRef<number | null>(null);
  const prevPeers = useRef(1);
  const statsSig = useRef("");

  const [stats, setStats] = useState<WorldStats3D | null>(null);
  const [isCoarse, setIsCoarse] = useState(false);
  const impactRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const [profile, setProfile] = useState({ name: boot.name, suit: boot.suit });
  const [sound, setSound] = useState(boot.sound);
  const [quality, setQuality] = useState<Quality>(boot.quality);
  const [wind, setWind] = useState(true);
  const [paused, setPaused] = useState(false);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [plans, setPlans] = useState(readPlans);
  const [editor, setEditor] = useState(false);
  const [code, setCode] = useState("");
  const [emotes, setEmotes] = useState(false);
  const [voice, setVoice] = useState<VoiceState>({ enabled:false, pending:false, connected:0, error:"" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const stateRef = useRef({ profile, sound, quality });
  stateRef.current = { profile, sound, quality };

  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    setIsCoarse(mq.matches);
    const fn = (e: MediaQueryListEvent) => setIsCoarse(e.matches);
    if (mq.addEventListener) mq.addEventListener("change", fn);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", fn);
    };
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  /* ---------------- room plumbing ---------------- */

  const startRoom = useCallback(
    (rawCode: string, host: boolean) => {
      const world = worldRef.current;
      if (!world) return;
      const code = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      if (!CODE_RE.test(code)) {
        showToast("Код комнаты — 4–6 латинских букв или цифр.");
        return;
      }
      const old = roomRef.current;
      if (old) {
        old.close(true);
        roomRef.current = null;
      }
      const meId = "p" + Math.random().toString(36).slice(2, 8);
      setRoom({
        code,
        role: host ? "host" : "guest",
        status: "connecting",
        detail: "",
        connected: 0,
        local: false,
      });
      const r = new Room(code, meId, host, {
        onVoice: setVoice,
        onMessage: (msg: NetMsg, from: string) => world.applyNet(msg, from),
        onStatus: (status, info) => {
          setRoom((prev) =>
            prev && prev.code === code
              ? { ...prev, status, detail: info.detail, connected: info.connected, local: info.local }
              : prev
          );
        },
        onPeerOpen: () => world.pokeNet(),
      });
      roomRef.current = r;
      world.setNet(meId, (m: NetMsg) => r.send(m), Date.now(), host);
      const url = new URL(window.location.href);
      url.searchParams.set("r", code);
      window.history.replaceState(null, "", url.toString());
      world.addFeed(
        host ? `Комната ${code} открыта. Отправь ссылку другу.` : `Подключаемся к комнате ${code}…`,
        "net"
      );
    },
    [showToast]
  );

  const leaveRoom = useCallback(() => {
    const r = roomRef.current;
    if (r) {
      r.close(true);
      roomRef.current = null;
    }
    worldRef.current?.setNet("", null, 0);
    setRoom(null);
    setShareOpen(false);
    setCode("");
    setCopied(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("r");
    window.history.replaceState(null, "", url.toString());
    worldRef.current?.addFeed("Ты вышел из комнаты. Локальный режим.", "info");
  }, []);

  /* ---------------- mount 3D World ---------------- */

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;
    const sfx = new Sfx();
    sfx.enabled = boot.sound;
    sfxRef.current = sfx;

    let world: World3D;
    try {
      world = new World3D({
        container,
        sfx,
        quality: boot.quality,
        onImpact: (received, head) => {
          // Impacts should appear on the hit frame, independently of React telemetry.
          const el = received ? impactRef.current : markerRef.current;
          if (!el) return;
          el.dataset.head = String(head);
          const label = el.querySelector("span");
          if (label) label.textContent = received ? (head ? "Снежок в лицо!" : "Тебя задели") : (head ? "В голову  +2" : "+1");
          for (const animation of el.getAnimations()) animation.cancel();
          if (head && received && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            const spray = el.querySelector("i");
            spray?.getAnimations().forEach(animation => animation.cancel());
            spray?.animate([
              { transform: "scale(0.24)", opacity: 1 },
              { transform: "scale(0.84)", opacity: 0.9, offset: 0.34 },
              { transform: "scale(1.14)", opacity: 0 },
            ], { duration: 320, easing: "ease-out" });
          }
          el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], {
            duration: head ? 680 : 410, easing: "ease-out",
          });
        },
        onStats: (s) => {
          const sig = [
            s.score, s.team, s.teams.join(","), s.walking, s.result,
            s.peers.map(p => p.name + p.suit).join("|"),
            s.tool,
            s.buildKind,
            s.digRaise,
            s.xray,
            s.inTunnel,
            s.holding,
            s.selfMode,
            s.selfDown,
            s.charging,
            s.charge,
            s.dashCd,
            s.secondsLeft,
            s.people,
            Math.round(s.fps / 5),
            s.ping,
            s.fpsView,
            s.balls,
            s.structures,
            s.tunnels,
            s.feed.slice(-4).map((f) => f.id + f.text).join("|"),
          ].join("|");
          if (sig !== statsSig.current) {
            statsSig.current = sig;
            setStats(s);
          }
        },
        playerName: boot.name,
        playerSuit: boot.suit,
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : "WebGL недоступен");
      return;
    }

    worldRef.current = world;
    (window as unknown as { __snowfall3d?: World3D }).__snowfall3d = world;
    world.setWind(true);

    const params = new URLSearchParams(window.location.search);
    const code = (params.get("r") ?? "").toUpperCase();
    if (CODE_RE.test(code)) {
      setCode(code.slice(0, 6));
      setShareOpen(true);
    }

    return () => {
      const r = roomRef.current;
      if (r) {
        r.close(true);
        roomRef.current = null;
      }
      world.destroy();
      worldRef.current = null;
      sfxRef.current = null;
      delete (window as unknown as { __snowfall3d?: World3D }).__snowfall3d;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
    };
  }, []);

  const unlock = useCallback(() => sfxRef.current?.unlock(), []);

  useEffect(() => {
    const cur = stateRef.current;
    worldRef.current?.setProfile(profile.name.trim() || "Гость", profile.suit);
    saveStored({ name: cur.profile.name, suit: cur.profile.suit, sound: cur.sound, quality: cur.quality });
  }, [profile, sound, quality]);

  const updateProfile = useCallback((patch: Partial<{ name: string; suit: number }>) => {
    setProfile((prev) => {
      const next = { ...prev, ...patch };
      if (patch.suit !== undefined) next.suit = safeSuit(patch.suit);
      if (patch.name !== undefined) next.name = patch.name.slice(0, 18);
      return next;
    });
  }, []);

  const toggleSound = useCallback(() => {
    unlock();
    sfxRef.current?.setEnabled(!sound);
    if (!sound) showToast("Звук включён");
    setSound(!sound);
  }, [showToast, sound, unlock]);

  const handleQuality = useCallback((q: Quality) => {
    setQuality(q);
    worldRef.current?.setQuality(q);
  }, []);

  const toggleWind = useCallback(() => {
    unlock();
    setWind((prev) => {
      worldRef.current?.setWind(!prev);
      return !prev;
    });
  }, [unlock]);

  const togglePause = useCallback(() => {
    unlock();
    setPaused((prev) => {
      worldRef.current?.setPaused(!prev);
      return !prev;
    });
  }, [unlock]);

  const handleClear = useCallback(() => {
    unlock();
    if (!clearArmed) {
      setClearArmed(true);
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
      clearTimer.current = window.setTimeout(() => setClearArmed(false), 2800);
      showToast("Нажми ещё раз, чтобы расчистить 3D-поле.");
      return;
    }
    setClearArmed(false);
    worldRef.current?.clearField(true);
  }, [clearArmed, showToast, unlock]);

  const handleInvite = useCallback(() => {
    unlock();
    setShareOpen(true);
    setSettingsOpen(false);
  }, [unlock]);

  const link = room ? inviteLink(room.code) : "";

  const handleCopy = useCallback(async () => {
    if (!link) return;
    const ok = await copyText(link);
    if (ok) {
      setCopied(true);
      showToast("Ссылка скопирована — отправь её другу!");
      window.setTimeout(() => setCopied(false), 2400);
    } else {
      showToast("Скопируй ссылку вручную.");
    }
  }, [link, showToast]);

  /* ---------------- keyboard shortcuts ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (e.code === "Escape") {
        setShareOpen(false);
        setEditor(false);
        setEmotes(false);
        setSettingsOpen(false);
        return;
      }
      if (shareOpen || editor || settingsOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.repeat) return;
      if (e.code === "KeyP") togglePause();
      else if (e.code === "KeyM") toggleSound();
      else if (e.code === "KeyB") worldRef.current?.quickBuild("snowman");
      else if (e.code === "KeyX") worldRef.current?.quickSmash();
      else if (e.code === "KeyV" && !e.repeat) worldRef.current?.startBattle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shareOpen, editor, settingsOpen, togglePause, toggleSound]);

  useEffect(() => {
    const n = stats?.peers.length ?? 1;
    if (!stats?.fpsView && n > prevPeers.current) {
      const list = stats?.peers ?? [];
      const newest = list[list.length - 1];
      if (newest) showToast(`${newest.name} в 3D-долине!`);
    }
    prevPeers.current = n;
  }, [stats, showToast]);

  const battle = !!stats?.fpsView;
  useEffect(() => {
    if (battle) {
      setToast(null);
      setEditor(false);
      setEmotes(false);
      setShareOpen(false);
      setSettingsOpen(false);
    }
  }, [battle]);

  const tool = stats?.tool ?? "ball";
  const buildKind = stats?.buildKind ?? "igloo";
  const people = stats?.peers.length ?? 1;
  const modal = shareOpen || settingsOpen || editor;
  const line = room ? roomLine(room, people) : null;
  const planLabel = plans.active < 0 ? "Автозастройка" : "База " + (plans.active + 1);
  useEffect(() => { worldRef.current?.setInputBlocked(modal); }, [modal]);
  useEffect(() => { worldRef.current?.setPlan(plans.slots[plans.active] ?? ""); }, [plans]);
  useEffect(() => { if (stats?.result) showToast(stats.result); }, [stats?.result, showToast]);
  useEffect(() => { if (voice.error) showToast(voice.error); }, [voice.error, showToast]);
  useEffect(() => {
    const stop = () => roomRef.current?.voice.disable();
    window.addEventListener("pagehide", stop);
    return () => window.removeEventListener("pagehide", stop);
  }, []);

  function toggleVoice() {
    if (voice.enabled || voice.pending) roomRef.current?.voice.disable();
    else void roomRef.current?.voice.enable();
  }
  function join(host: boolean) {
    unlock();
    const clean = profile.name.trim();
    if (!clean) return;
    updateProfile({ name: clean });
    worldRef.current?.setProfile(clean, profile.suit);
    startRoom(host ? shortId(6) : code, host);
    if (!host) setShareOpen(false);
  }
  function fight() {
    unlock();
    if (room && people < 2) { handleInvite(); return; }
    if (room && room.role === "guest") showToast("Запрос на старт отправлен хозяину комнаты");
    worldRef.current?.startBattle();
  }

  return (
    <div className={`prime relative h-dvh w-full overflow-hidden bg-[#060d19] font-sans text-[#eef6ff] select-none ${battle ? "in-battle" : ""}`}>
      {/* Full-viewport 3D Three.js WebGL canvas */}
      <div ref={stageRef} className="absolute inset-0 h-full w-full" aria-label="3D Снежная долина" />

      {webglError && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#060d19] p-6 text-center">
          <div className="glass max-w-md rounded-3xl p-6">
            <h2 className="font-display text-3xl text-white">Нужен WebGL</h2>
            <p className="mt-2 text-sm text-[#b9cde2]">{webglError}</p>
          </div>
        </div>
      )}

      <div ref={impactRef} className="snow-impact" aria-hidden="true"><i /><span /></div>
      <div ref={markerRef} className="hit-marker" aria-hidden="true"><span /></div>
      {battle && (
        <>
          <div className="crosshair" aria-hidden="true">
            <i /><i /><i /><i />
          </div>
          <div className="match-board">
            {room && <span className="spark">Искра <b>{stats.teams[0]}</b></span>}
            <strong>{Math.floor(stats.secondsLeft / 60)}:{String(stats.secondsLeft % 60).padStart(2, "0")}</strong>
            {room ? <span className="ice"><b>{stats.teams[1]}</b> Лёд</span> : <span>PvE · {stats.score} очк.</span>}
          </div>
          <div className="battle-help">{isCoarse ? "Веди пальцем для прицеливания" : "ЛКМ — бросок и заряд　·　Shift — шаг　·　F — рывок　·　Esc — курсор"}</div>
          {stats.charging && <div className="charge-track"><div style={{transform:`scaleX(${stats.charge})`}} /></div>}
          {(stats.selfMode === "down" || stats.selfMode === "rag") &&
            <div className="recover">{stats.selfMode === "down" ? "Возвращение" : "Сбит с ног"}<i style={{transform:`scaleX(${1-stats.selfDown})`}} /></div>}
        </>
      )}
      <header className="topbar">
        <div className="brand-strip">
          <img src={logo} alt="" />
          <div><h1>Праймснежки</h1>
            <small>{battle ? room ? "Команда · " + TEAM_NAMES[stats.team] : "Тренировка" : room ? "Комната " + room.code : "Свободная игра"}</small>
          </div>
        </div>
        <div className="actions">
          {room && <button title={voice.enabled ? "Отключить микрофон" : "Включить голос комнаты"} aria-label="Голосовой чат"
            aria-pressed={voice.enabled} className="mic" onClick={toggleVoice}><Icon name="mic"/>{voice.pending ? "…" : voice.enabled ? voice.connected : ""}</button>}
          <button className="sound-button" aria-label="Звук" title="Звук (M)" onClick={toggleSound}><Icon name={sound ? "sound" : "mute"}/></button>
          {battle && !room && <button onClick={() => worldRef.current?.leaveTraining()}>Выйти</button>}
          {(!battle || room) && <button className="room-button" onClick={handleInvite} aria-label="Комната">
            <Icon name="users"/><span>{room ? people + " в игре" : "Комната"}</span>
          </button>}
          <button aria-label="Настройки" title="Настройки и управление" onClick={()=>setSettingsOpen(true)}><Icon name="sliders"/></button>
        </div>
      </header>
      {!battle && <>
        <div className="mode-bar">
          <button onClick={()=>setEditor(true)} className="base-button"><Icon name="castle"/><span>Моя база<small>{planLabel}</small></span></button>
          <button onClick={fight} className="fight-button primary" title={room ? "Командный бой (V)" : "Тренировка с ботами (V)"}>
            <Icon name="target"/>{room ? "В бой" : "В бой · PvE"} <kbd>V</kbd>
          </button>
        </div>
        <div className="world-controls">
          <button aria-label="Приблизить" onClick={()=>worldRef.current?.zoomCamera(-4)}>+</button>
          <button aria-label="Отдалить" onClick={()=>worldRef.current?.zoomCamera(4)}>−</button>
          <button aria-label="Повернуть камеру" onClick={()=>worldRef.current?.rotateCamera(Math.PI/4)}><Icon name="rotate"/></button>
          <button aria-label="Эмоции" onClick={()=>setEmotes(!emotes)}><Icon name="smile"/></button>
        </div>
        {emotes && <div className="express">{EMOTE_TEXTS.map((text,i)=><button key={i} title={text} onClick={()=>{worldRef.current?.sendEmote(i);setEmotes(false)}}>{EMOTE_EMOJIS[i]}</button>)}</div>}
        <div className="tool-area">
          {tool === "build" && <div className="build-items">
            {BUILD_LIST.map(kind=><button key={kind} aria-pressed={kind===buildKind} onClick={()=>worldRef.current?.setBuildKind(kind)}>{BUILD_META[kind].short}</button>)}
            <button aria-label="Развернуть постройку" onClick={()=>worldRef.current?.rotateBuild()}><Icon name="rotate"/></button>
          </div>}
          {tool === "dig" && <div className="build-items">
            <button aria-pressed={!stats?.digRaise} onClick={()=>worldRef.current?.setDigRaise(false)}>Копать</button>
            <button aria-pressed={stats?.digRaise} onClick={()=>worldRef.current?.setDigRaise(true)}>Насыпать</button>
          </div>}
          {tool === "tunnel" && <div className="build-items"><button onClick={()=>worldRef.current?.toggleXray()}>Разрез {stats?.xray ? "вкл" : "выкл"} · T</button></div>}
          {stats?.holding && <div className="build-items">Снежок · Ø {Math.round(stats.holdRadius*200)} см</div>}
          <nav className="toolbox" aria-label="Инструменты">
            {TOOLS.map(t=><button key={t.id} aria-pressed={t.id===tool} onClick={()=>{unlock();worldRef.current?.setTool(t.id)}}>
              <Icon name={t.icon}/><span>{t.label}</span><kbd>{t.keyHint}</kbd>
            </button>)}
          </nav>
        </div>
        <div className="field-info"><b>{stats?.fps ?? "…"} FPS</b> · {stats?.structures ?? 0} постр. · {stats?.score ?? 0} очк.</div>
        <div className="play-hint">WASD — бег　 /　 Shift — шаг　 /　 ПКМ — обзор</div>
      </>}
      {isCoarse && !modal && <TouchControls worldRef={worldRef} battle={battle}/>}
      {stats?.walking && <div className="walking">Тихий шаг</div>}
      {paused && <button className="resume" onClick={togglePause}>Продолжить · P</button>}
      {toast && <div className="notice" role="status">{toast}</div>}
      {editor && !battle && <Modal eyebrow="Редактор арены" title="Моя база" onClose={()=>setEditor(false)}>
        <BaseEditor value={plans} onSave={next=>{setPlans(next);setEditor(false);showToast(next.active < 0 ? "Включена автозастройка" : "Шаблон сохранён на устройстве")}}/>
      </Modal>}
      {shareOpen && <Modal eyebrow="Праймснежки / По сети" title={room ? "Комната " + room.code : "Играть вместе"} onClose={()=>setShareOpen(false)}>
        {!room ? <>
          <OutfitPanel profile={profile} update={updateProfile}/>
          <label>Код комнаты<input placeholder="Например, FR72XK" value={code} maxLength={6}
            onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,""))}/></label>
          <div className="two">
            <button onClick={()=>join(true)} disabled={!profile.name.trim()} className={!code ? "primary" : ""}>Создать комнату</button>
            <button onClick={()=>join(false)} disabled={!profile.name.trim() || !CODE_RE.test(code)} className={code ? "primary" : ""}>Войти</button>
          </div>
          <p>Команды формируются автоматически. На арене обе стороны получают базу игрока, начавшего матч. Микрофон по умолчанию выключен.</p>
        </> : <>
          <p>{line?.text}</p>
          {!battle && <div className="roster">{stats?.peers.map(p=><div key={p.id}><span>{p.name}</span><span>{p.score} очк.</span></div>)}</div>}
          <label>Приглашение<input readOnly value={link} onFocus={e=>e.target.select()}/></label>
          <button className="wide primary" onClick={handleCopy}><Icon name={copied?"check":"copy"}/>{copied ? "Скопировано" : "Скопировать ссылку"}</button>
          {location.protocol === "file:" && <p>Этот файл открыт локально. На другом устройстве открой игру и введи код комнаты.</p>}
          <div className="two"><button onClick={toggleVoice}><Icon name="mic"/>{voice.pending ? "Отменить" : voice.enabled ? "Отключить голос" : "Включить голос"}</button>
            <button onClick={leaveRoom}>{room.role === "host" ? "Закрыть комнату" : "Выйти из комнаты"}</button></div>
          <p>{voice.error || (voice.enabled ? "Микрофон включён. Собеседников в канале — " + voice.connected : "Голосовой канал общий для всей комнаты. При включении тебя услышат другие участники канала.")}</p>
          {voice.error && voice.enabled && <button onClick={()=>roomRef.current?.voice.resume()}>Слушать</button>}
          <button className="wide" onClick={()=>setShareOpen(false)}>К игре</button>
        </>}
      </Modal>}
      {settingsOpen && <Modal eyebrow="Праймснежки" title="Настройки" onClose={()=>setSettingsOpen(false)}>
        {!battle && <OutfitPanel profile={profile} update={updateProfile}/>}
        <div className="tabs">{(["low","mid","high"] as Quality[]).map(q=><button key={q} aria-pressed={quality===q} onClick={()=>handleQuality(q)}>{QUALITY_LABEL[q]}</button>)}</div>
        <p>{QUALITY_HINT[quality]} · {stats?.fps ?? "…"} FPS</p>
        <div className="tabs">
          <button aria-pressed={sound} onClick={toggleSound}><Icon name={sound?"sound":"mute"}/>Звук</button>
          <button aria-pressed={wind} onClick={toggleWind}><Icon name="wind"/>Ветер</button>
          <button onClick={()=>{togglePause();setSettingsOpen(false)}}>{paused?"Играть":"Пауза"}</button>
        </div>
        <p>{isCoarse ? "Джойстик слева — бег. Удерживай «Шаг» для тихой ходьбы. В бою веди пальцем для прицеливания и удерживай снежок для заряда." :
          "WASD — бег, Shift — тихий шаг, F — рывок, пробел — прыжок. ПКМ или Q и E вращают камеру, колесо меняет масштаб. ЛКМ — бросок, удерживай для заряда."}</p>
        <p>В свободной игре строй прямо на снегу. «Моя база» открывает отдельный план для матча. За 90 секунд набери больше очков, чем соперник. В корпус — одно очко, в голову — два. Свои не получают урона.</p>
        {!battle && <button className="wide" onClick={handleClear}>{clearArmed ? "Подтвердить расчистку" : "Расчистить прогулочную зону"}</button>}
      </Modal>}
    </div>
  );
}
