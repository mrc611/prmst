export const TAU = Math.PI * 2;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent exponential approach. */
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  a + (b - a) * (1 - Math.exp(-lambda * dt));
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const rndi = (a: number, b: number) => Math.floor(rnd(a, b + 1));
export const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
export const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInOut = (t: number) => {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function shortId(n = 6): string {
  let s = "";
  for (let i = 0; i < n; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

/** Deterministic hash → [0,1). */
export function hash1(n: number, seed = 0): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed + 0x165667b1, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Smooth 1D value noise, deterministic. */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  return lerp(hash1(i, seed), hash1(i + 1, seed), s) * 2 - 1;
}

export function fbm1(x: number, seed = 0, octaves = 3): number {
  let v = 0;
  let amp = 0.6;
  let fr = 1;
  for (let o = 0; o < octaves; o++) {
    v += noise1(x * fr, seed + o * 37) * amp;
    amp *= 0.5;
    fr *= 2.07;
  }
  return v;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

export const fmtInt = (n: number): string => Math.round(n).toLocaleString("ru-RU");

export function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const num = parseInt(full, 16);
  return `rgba(${(num >> 16) & 255},${(num >> 8) & 255},${num & 255},${alpha})`;
}

/** Normalise a colour to a lighter / darker version (mix with white / black). */
export function shade(hex: string, amount: number): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const mix = (c: number) =>
    Math.round(amount >= 0 ? lerp(c, 255, amount) : lerp(c, 8, -amount));
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
}

export interface Suit {
  key: string;
  label: string;
  jacket: string;
  light: string;
  dark: string;
  pants: string;
  pantsDark: string;
  hat: string;
  pom: string;
  mitten: string;
  scarf: string;
  skin: string;
}

export const SUITS: Suit[] = [
  {
    key: "mint",
    label: "Мята",
    jacket: "#58bda9",
    light: "#a9ecde",
    dark: "#2a7568",
    pants: "#1d3340",
    pantsDark: "#122532",
    hat: "#f0f4f1",
    pom: "#ffffff",
    mitten: "#e2643f",
    scarf: "#f2c14e",
    skin: "#f2d3bd",
  },
  {
    key: "coral",
    label: "Коралл",
    jacket: "#e8785f",
    light: "#ffb4a0",
    dark: "#9c4433",
    pants: "#2a2f45",
    pantsDark: "#191d30",
    hat: "#f6efe7",
    pom: "#fff8ee",
    mitten: "#f0f4f1",
    scarf: "#f7d9a0",
    skin: "#f0cfb6",
  },
  {
    key: "amber",
    label: "Янтарь",
    jacket: "#e9b44c",
    light: "#ffdf9b",
    dark: "#9a6f1e",
    pants: "#2b3345",
    pantsDark: "#1a2130",
    hat: "#f4efe4",
    pom: "#fffdf5",
    mitten: "#e8785f",
    scarf: "#e8785f",
    skin: "#f2d3bd",
  },
  {
    key: "lavender",
    label: "Лаванда",
    jacket: "#9a86e0",
    light: "#cbbdfa",
    dark: "#5b4a9c",
    pants: "#23263c",
    pantsDark: "#15172a",
    hat: "#f1effa",
    pom: "#ffffff",
    mitten: "#f2f6ff",
    scarf: "#ffd6a0",
    skin: "#f4d8c4",
  },
  {
    key: "sky",
    label: "Небо",
    jacket: "#5a9fe0",
    light: "#a7d0fa",
    dark: "#2f5f96",
    pants: "#1f2a3c",
    pantsDark: "#131b2a",
    hat: "#eef4fb",
    pom: "#ffffff",
    mitten: "#e8785f",
    scarf: "#f2c14e",
    skin: "#f2d3bd",
  },
  {
    key: "cherry",
    label: "Вишня",
    jacket: "#c9527a",
    light: "#f2a0bd",
    dark: "#7d2b49",
    pants: "#262437",
    pantsDark: "#171624",
    hat: "#f7ecf0",
    pom: "#fff7fa",
    mitten: "#f4f7fa",
    scarf: "#f5d9a8",
    skin: "#f0cfb6",
  },
];

const CALLSIGNS = [
  "Снегирь",
  "Полярник",
  "Метелица",
  "Иней",
  "Пурга",
  "Сугроб",
  "Пингвин",
  "Лыжник",
  "Вьюга",
  "Наледь",
  "Снежок",
  "Тундра",
];

export function randomName(): string {
  return `${pick(CALLSIGNS)} ${rndi(10, 99)}`;
}

export function safeSuit(i: number): number {
  return Number.isSafeInteger(i) && i >= 0 && i < 1e9 ? i : 0;
}

// The integer travels in the existing profile fields. All peers reconstruct the
// same outfit without sending textures or allocating materials on state updates.
export function outfit(seed: number): Suit {
  const id = safeSuit(seed);
  if (id < SUITS.length) return SUITS[id];
  const color = (part: number, low: number, range: number) => {
    const channels = [0, 1, 2].map(c => Math.floor(low + range * hash1(id, part * 3 + c)));
    return "#" + channels.map(c => c.toString(16).padStart(2, "0")).join("");
  };
  return {
    ...SUITS[Math.floor(hash1(id, 42) * SUITS.length)], key: String(id), label: "№ " + id,
    jacket: color(1, 55, 181), pants: color(2, 20, 75), hat: color(3, 65, 185),
    scarf: color(4, 95, 159), mitten: color(5, 30, 200), pom: color(6, 130, 125),
    dark: color(7, 20, 96), light: color(8, 155, 100),
  };
}
