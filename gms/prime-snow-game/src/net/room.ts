import { Voice, type VoiceState } from "./voice";
import Peer from "peerjs";
import type { DataConnection } from "peerjs";
import type { NetMsg } from "../game/protocol";

export type RoomStatus = "idle" | "connecting" | "waiting" | "online" | "error" | "closed";

export interface RoomHandlers {
  onMessage: (msg: NetMsg, from: string) => void;
  onStatus: (status: RoomStatus, info: { detail: string; connected: number; local: boolean }) => void;
  onVoice: (state: VoiceState) => void;
  onPeerOpen: () => void;
}

interface Envelope {
  f: string;
  n: number;
  m: NetMsg;
}

const PEER_PREFIX = "snowfall2-v2-";

function hostPeerId(code: string): string {
  return PEER_PREFIX + code.toLowerCase();
}

/**
 * Star-topology room. The creator ("host") registers a PeerJS id derived from
 * the room code; guests dial the host. The host relays every message to the
 * other guests. A BroadcastChannel mirrors all messages between tabs of the
 * same browser, so two tabs can play even when the public PeerJS broker is
 * unreachable. Every envelope carries a sender id + sequence number, which
 * makes relayed duplicates trivial to drop.
 */
export class Room {
  readonly voice: Voice;
  readonly code: string;
  readonly meId: string;
  readonly host: boolean;
  private h: RoomHandlers;
  private peer: Peer | null = null;
  private conns = new Map<string, DataConnection>();
  private hostConn: DataConnection | null = null;
  private bc: BroadcastChannel | null = null;
  private seq = 0;
  private seen = new Set<string>();
  private seenOrder: string[] = [];
  private status: RoomStatus = "idle";
  private detail = "";
  private localReach = false;
  private closed = false;
  private retryTimer: number | null = null;
  private peerRetries = 0;
  private hostOnline = false;
  private isFatal = false;

  constructor(code: string, meId: string, host: boolean, handlers: RoomHandlers) {
    this.code = code.toUpperCase();
    this.meId = meId;
    this.host = host;
    this.h = handlers;
    this.voice = new Voice(meId, m => this.send(m), handlers.onVoice, () => this.peer?.options.config);
    try {
      if (typeof BroadcastChannel !== "undefined") {
        this.bc = new BroadcastChannel("snowfall2:" + this.code);
        this.bc.onmessage = (ev) => this.ingest(ev.data as Envelope, "bc", "");
      }
    } catch {
      this.bc = null;
    }
    this.openPeer();
  }

  private setStatus(status: RoomStatus, detail = ""): void {
    this.status = status;
    this.detail = detail;
    const connected = this.host ? this.conns.size : this.hostConn ? 1 : 0;
    this.h.onStatus(status, { detail, connected, local: this.localReach });
  }

  getStatus(): { status: RoomStatus; detail: string; connected: number; local: boolean } {
    return {
      status: this.status,
      detail: this.detail,
      connected: this.host ? this.conns.size : this.hostConn ? 1 : 0,
      local: this.localReach,
    };
  }

  private openPeer(): void {
    if (this.closed) return;
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    let peer: Peer;
    try {
      const opts = { debug: 0, serialization: "json" as const };
      peer = this.host ? new Peer(hostPeerId(this.code), opts) : new Peer(opts);
    } catch (err) {
      this.scheduleRetry("Браузер не дал открыть P2P-канал", true);
      void err;
      return;
    }
    this.peer = peer;
    this.setStatus("connecting", this.host ? "Поднимаем комнату…" : "Ищем комнату…");

    peer.on("open", () => {
      if (this.closed) return;
      this.peerRetries = 0;
      if (this.host) {
        this.setStatus(this.conns.size > 0 ? "online" : "waiting", "");
      } else {
        this.connectToHost();
      }
    });

    peer.on("connection", (conn) => {
      if (!this.host) return;
      this.attach(conn, true);
    });

    peer.on("disconnected", () => {
      if (this.closed) return;
      // lost the signalling socket – try to come back, data channels may live on
      try {
        peer.reconnect();
      } catch {
        /* ignore */
      }
    });

    peer.on("error", (err: Error & { type?: string }) => {
      if (this.closed) return;
      const type = err.type ?? "";
      if (type === "unavailable-id") {
        this.isFatal = true;
        this.setStatus(
          "error",
          "Комната с таким кодом уже открыта. Создайте новую или попросите ссылку у друга."
        );
        return;
      }
      if (type === "peer-unavailable" && !this.host) {
        this.setStatus(this.localReach ? "waiting" : "waiting", "Хост ещё не подключился");
        this.scheduleRetry("", false, 5000);
        return;
      }
      if (type === "browser-incompatible") {
        this.isFatal = true;
        this.setStatus("error", "Браузер не поддерживает WebRTC");
        return;
      }
      // network / server / ssl errors: keep retrying quietly
      this.scheduleRetry("Нет связи с P2P-сервером", true, 6000);
    });

    peer.on("close", () => {
      if (this.closed) return;
      this.scheduleRetry("Канал закрыт", true, 3000);
    });
  }

  private scheduleRetry(detail: string, local: boolean, ms = 4000): void {
    if (this.closed || this.isFatal) return;
    this.localReach = local;
    if (this.status !== "online") this.setStatus("connecting", detail);
    if (this.retryTimer != null) return;
    this.peerRetries++;
    const delay = Math.min(ms + this.peerRetries * 1500, 20000);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.closed) return;
      if (this.host && this.conns.size > 0) return;
      if (!this.host && this.hostConn?.open) return;
      this.openPeer();
    }, delay);
  }

  private connectToHost(): void {
    const peer = this.peer;
    if (!peer || this.closed) return;
    if (this.hostConn) return;
    let conn: DataConnection;
    try {
      conn = peer.connect(hostPeerId(this.code), {
        reliable: true,
        serialization: "json",
        metadata: { n: this.meId },
      });
    } catch {
      this.scheduleRetry("Не удалось набрать комнату", true);
      return;
    }
    this.hostConn = conn;
    this.attach(conn, false);
    this.setStatus("connecting", "Стучимся в комнату…");
  }

  private attach(conn: DataConnection, incoming: boolean): void {
    const key = conn.peer;
    if (incoming) this.conns.set(key, conn);
    conn.on("open", () => {
      if (this.closed) return;
      if (this.host) {
        this.setStatus("online", "");
      } else {
        this.hostOnline = true;
        this.setStatus("online", "");
      }
      this.h.onPeerOpen();
    });
    conn.on("data", (data) => {
      if (this.closed) return;
      this.ingest(data as Envelope, incoming ? "peer" : "host", incoming ? key : "");
    });
    conn.on("close", () => {
      if (incoming) this.conns.delete(key);
      if (!incoming && this.hostConn === conn) {
        this.hostConn = null;
        this.hostOnline = false;
        if (!this.closed) {
          this.setStatus("connecting", "Связь с хостом потеряна, переподключаемся…");
          this.scheduleRetry("", true, 1500);
        }
      } else if (this.host && !this.closed) {
        this.setStatus(this.conns.size > 0 ? "online" : "waiting", "");
      }
    });
    conn.on("error", () => {
      if (incoming) this.conns.delete(key);
    });
  }

  private ingest(env: Envelope, via: "peer" | "host" | "bc", fromConn: string): void {
    if (!env || typeof env !== "object" || typeof env.f !== "string") return;
    if (env.f === this.meId) return;
    const key = `${env.f}:${env.n}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > 800) {
      const old = this.seenOrder.shift();
      if (old) this.seen.delete(old);
    }
    if (via === "bc") this.localReach = true;
    if (via === "host") this.localReach = true;

    // relay: the host forwards traffic between guests on different transports
    if (this.host) {
      for (const [pid, c] of this.conns) {
        if (pid === fromConn) continue;
        try {
          if (c.open) c.send(env);
        } catch {
          /* ignore */
        }
      }
    }

    if (env.m.t === "voice") {
      void this.voice.accept(env.m, env.f);
      return;
    }
    if (env.m.t === "hi") this.voice.hello(env.f);
    if (env.m.t === "bye") this.voice.leave(env.f);
    this.h.onMessage(env.m, env.f);
    // a living room is "online" again
    if (this.status === "waiting" && !this.host) this.setStatus("online", "");
  }

  send(msg: NetMsg): void {
    if (this.closed) return;
    const env: Envelope = { f: this.meId, n: ++this.seq, m: msg };
    try {
      this.bc?.postMessage(env);
    } catch {
      /* ignore */
    }
    if (this.host) {
      for (const c of this.conns.values()) {
        try {
          if (c.open) c.send(env);
        } catch {
          /* ignore */
        }
      }
    } else {
      try {
        if (this.hostConn?.open) this.hostConn.send(env);
      } catch {
        /* ignore */
      }
    }
  }

  /** True when a P2P data channel to the room exists (hosting alone counts as up). */
  get connected(): boolean {
    return this.host ? this.status !== "error" : this.hostOnline;
  }

  get hasPeers(): boolean {
    return this.conns.size > 0 || this.hostOnline || this.localReach;
  }

  close(announce = true): void {
    if (this.closed) return;
    this.voice.disable();
    if (announce) this.send({ t: "bye" });
    this.closed = true;
    if (this.retryTimer != null) window.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    for (const c of [...this.conns.values(), this.hostConn].filter((x): x is DataConnection => !!x)) {
      try {
        c.close();
      } catch {
        /* ignore */
      }
    }
    this.conns.clear();
    this.hostConn = null;
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.peer = null;
    try {
      this.bc?.close();
    } catch {
      /* ignore */
    }
    this.bc = null;
    this.setStatus("closed", "");
  }
}
