import type { BuildKind } from "./protocol";
import type { Structures3D } from "./structures3d";
import type { Terrain3D } from "./terrain3d";
import { hash1 } from "./util";

export const COLS = 9;
export const EMPTY = ".".repeat(COLS * 4);
export const LIMIT = 12;
export const PIECES = {
  w: ["wall", 0, "Стена"], v: ["wall", Math.PI / 2, "Борт"],
  t: ["tower", 0, "Башня"], i: ["igloo", 0, "Иглу"], b: ["bridge", 0, "Мост"],
} as const;
export type Piece = keyof typeof PIECES;
export const TEAM_NAMES = ["Искра", "Лёд"] as const;
export const TEAM_COLORS = ["#ee482a", "#2484fc"] as const;
export type Team = 0 | 1;
export interface Match {
  id: string;
  layout: string;
  roster: string[];
}

export function validPlan(plan: unknown): plan is string {
  return typeof plan === "string" && plan.length === EMPTY.length &&
    /^[.wvtib]+$/.test(plan) && plan.replace(/\./g, "").length <= LIMIT;
}

export function autoBase(seed = Math.floor(Math.random() * 1e8)): string {
  const cells = EMPTY.split("");
  let i = 0;
  const pick = (n: number) => Math.floor(hash1(i++, seed) * n);
  for (const side of [0, 5]) {
    cells[side + pick(4)] = "w";
    cells[9 + side + pick(4)] = "t";
    cells[18 + side + pick(4)] = pick(2) ? "w" : "v";
    cells[27 + side + pick(4)] = pick(2) ? "i" : "b";
  }
  cells[4 + 9 * pick(3)] = "w";
  return cells.join("");
}

// A 180-degree rotation gives both teams identical left/right lines of sight.
export function populateArena(field: Structures3D, ground: Terrain3D, plan: string): void {
  field.clear();
  ground.reset();
  for (const side of [1, -1]) {
    let n = 0;
    const place = (kind: BuildKind, x: number, z: number, angle = 0) => {
      field.build(kind, x * side, z * side, angle + (side > 0 ? Math.PI : 0),
        ground, "arena", "arena-" + side + "-" + n++);
    };
    for (let i = 0; i < plan.length; i++) {
      if (plan[i] === ".") continue;
      const [kind, angle] = PIECES[plan[i] as Piece];
      place(kind, (i % COLS - 4) * 8, 13 + Math.floor(i / COLS) * 8, angle);
    }
    place("wall", -6, 5, 0.35);
    place("wall", 12, 4, -0.3);
    place("tower", -20, 2);
    place("wall", 28, 6, Math.PI / 2);
    place("wall", -37, 8, -0.4);
    place("wall", 40, 22, 0.3);
    place("wall", -40, 31, -0.3);
  }
  field.update(0, 0);
}
