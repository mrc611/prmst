import type { Match, Team } from "./arena";
export type BodyMode = "stand" | "air" | "rag" | "down";

export type ToolMode = "ball" | "dig" | "tunnel" | "build" | "break";

export type BuildKind = "wall" | "igloo" | "tower" | "snowman" | "bridge" | "lantern";

export type Quality = "low" | "mid" | "high";

export interface TunnelWire {
  id: string;
  pts: Array<[number, number]>;
  radius: number;
}

export interface StructureWire {
  id: string;
  kind: BuildKind;
  x: number;
  z: number;
  rot: number;
  by: string;
}

export interface BallWire {
  id: string;
  x: number;
  y: number;
  z: number;
  r: number;
  vx: number;
  vy: number;
  vz: number;
  o: string;
}

export type NetMsg =
  | { t: "hi"; n: string; c: number; x: number; z: number; born: number; sc: number; to?: string; battle?: Match & { ms: number }; host?: boolean }
  | { t: "start"; layout: string }
  | { t: "voice"; to?: string; signal: "on" | "off" | RTCSessionDescriptionInit | RTCIceCandidateInit }
  | { t: "bye" }
  | {
      t: "st";
      x: number;
      y: number;
      z: number;
      vx: number;
      vy: number;
      vz: number;
      yaw: number;
      round?: string;
      points: number;
      tilt: number;
      s: BodyMode;
      inT: boolean;
      c: number;
      n: string;
      k: number;
      sc: number;
    }
  | {
      t: "ball";
      round?: string;
      id: string;
      x: number;
      y: number;
      z: number;
      r: number;
      vx: number;
      vy: number;
      vz: number;
    }
  | { t: "brm"; ids: string[] }
  | { t: "hitp"; round: string; to: string; head?: boolean; dx?: number; dz?: number; imp: number; x: number; z: number; by: string }
  | { t: "hitn"; i: number; imp: number; x: number; z: number; by: string }
  | { t: "bld"; s: StructureWire }
  | { t: "dmg"; id: string; x: number; y: number; z: number; imp: number; by: string }
  | { t: "dig"; x: number; z: number; r: number; d: number }
  | { t: "tun"; tun: TunnelWire }
  | { t: "tcol"; id: string }
  | {
      t: "snap";
      to: string;
      structures: StructureWire[];
      tunnels: TunnelWire[];
      balls?: BallWire[];
    }
  | { t: "clr" }
  | { t: "png"; ts: number }
  | { t: "pog"; to: string; ts: number }
  | { t: "emo"; k: number };

export interface PeerInfo {
  id: string;
  name: string;
  suit: number;
  score: number;
  team: Team;
  isLocal: boolean;
  online: boolean;
}

export interface FeedItem {
  id: number;
  text: string;
  kind: "build" | "break" | "hit" | "info" | "net" | "dig";
  at: number;
}
