import type { NetMsg } from "../game/protocol";

type VoiceMessage = Extract<NetMsg, { t: "voice" }>;
interface Link {
  pc: RTCPeerConnection;
  audio: HTMLAudioElement;
  candidates: RTCIceCandidateInit[];
}
export interface VoiceState {
  enabled: boolean;
  pending: boolean;
  connected: number;
  error: string;
}

// Only signaling goes through the room. Audio travels on private WebRTC links
// between participants who have explicitly joined the room's voice channel.
export class Voice {
  private stream?: MediaStream;
  private links = new Map<string, Link>();
  private generation = 0;
  private pending = false;
  private peers = new Set<string>();

  constructor(private id: string, private send: (msg: VoiceMessage) => void,
    private update: (state: VoiceState) => void, private config: () => RTCConfiguration | undefined) {}

  private report(error = "") {
    this.update({ enabled: !!this.stream, pending: this.pending, error,
      connected: [...this.links.values()].filter(l => l.pc.connectionState === "connected").length });
  }

  async enable() {
    if (this.stream || this.pending) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      this.report("Для голоса открой игру по HTTPS или на localhost.");
      return;
    }
    const token = ++this.generation;
    this.pending = true;
    this.report();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (token !== this.generation) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      this.stream = stream;
      this.pending = false;
      stream.getAudioTracks()[0].onended = () => this.disable();
      this.send({ t: "voice", signal: "on" });
      this.report();
    } catch {
      if (token !== this.generation) return;
      this.pending = false;
      this.report("Нет доступа к микрофону. Проверь разрешение браузера.");
    }
  }

  disable() {
    this.generation++;
    if (this.stream) this.send({ t: "voice", signal: "off" });
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = undefined;
    this.pending = false;
    for (const key of this.links.keys()) this.drop(key);
    this.report();
  }

  private drop(id: string) {
    const link = this.links.get(id);
    if (!link) return;
    this.links.delete(id);
    link.pc.close();
    link.audio.pause();
    link.audio.srcObject = null;
    this.report();
  }

  leave(id: string) {
    this.peers.delete(id);
    this.drop(id);
  }

  hello(id: string) {
    this.peers.add(id);
    if (this.stream && !this.links.has(id)) this.send({ t: "voice", signal: "on", to: id });
  }

  private connect(id: string): Link {
    const pc = new RTCPeerConnection(this.config());
    const audio = new Audio();
    const link = { pc, audio, candidates: [] };
    this.links.set(id, link);
    for (const track of this.stream!.getAudioTracks()) pc.addTrack(track, this.stream!);
    pc.ontrack = ({ track }) => {
      audio.srcObject = new MediaStream([track]);
      void audio.play().catch(() => this.report("Звук заблокирован. Нажми «Слушать»."));
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.send({ t: "voice", signal: candidate.toJSON(), to: id });
    };
    pc.onconnectionstatechange = () => {
      if (this.links.get(id) !== link) return;
      if (pc.connectionState === "failed" || pc.connectionState === "closed") this.drop(id);
      this.report();
    };
    return link;
  }

  resume() {
    for (const { audio } of this.links.values()) {
      if (audio.srcObject) void audio.play().then(() => this.report()).catch(() => this.report("Браузер заблокировал звук"));
    }
  }

  async accept({ signal, to }: VoiceMessage, from: string) {
    if (!this.stream || (to && to !== this.id) || !this.peers.has(from)) return;
    if (signal === "off") return this.drop(from);
    const token = this.generation;
    try {
      if (signal === "on") {
        if (this.links.has(from)) return;
        if (this.id > from) {
          this.send({ t: "voice", signal: "on", to: from });
          return;
        }
        const { pc } = this.connect(from);
        await pc.setLocalDescription(await pc.createOffer());
        if (token === this.generation) this.send({ t: "voice", to: from, signal: pc.localDescription!.toJSON() });
        return;
      }
      if (!signal || typeof signal !== "object") return;
      const link = this.links.get(from) ?? this.connect(from);
      const { pc, candidates } = link;
      if ("type" in signal) {
        if (signal.type !== "answer" && signal.type !== "offer") return;
        await pc.setRemoteDescription(signal);
        for (const ice of candidates.splice(0)) await pc.addIceCandidate(ice);
        if (signal.type === "offer") {
          await pc.setLocalDescription(await pc.createAnswer());
          if (token === this.generation) this.send({ t: "voice", to: from, signal: pc.localDescription!.toJSON() });
        }
      } else if (pc.remoteDescription) await pc.addIceCandidate(signal);
      else if (candidates.length < 64) candidates.push(signal);
    } catch {
      if (token === this.generation) {
        this.drop(from);
        this.report("Голосовая связь недоступна. Повторяем подключение…");
      }
    }
  }
}
