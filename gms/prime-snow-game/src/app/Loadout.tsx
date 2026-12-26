import { useState } from "react";
import { COLS, EMPTY, LIMIT, PIECES, autoBase, validPlan, type Piece } from "../game/arena";
import { outfit, SUITS } from "../game/util";
import { Icon } from "./ui";

const KEY = "prime-snow:bases:1";
export interface Plans { slots: string[]; active: number }
export function readPlans(): Plans {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || "null");
    if (Array.isArray(data?.slots) && data.slots.length === 3 && data.slots.every(validPlan) &&
      [-1, 0, 1, 2].includes(data.active)) return data;
  } catch { /* browser storage disabled */ }
  return { slots: [EMPTY, EMPTY, EMPTY], active: -1 };
}

function PieceIcon({ piece }: { piece: string }) {
  return <svg viewBox="0 0 28 28" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    {piece === "w" && <path d="M2 11h24v6H2zM10 11v6m8-6v6" />}
    {piece === "v" && <path d="M11 2h6v24h-6zM11 10h6m-6 8h6" />}
    {piece === "i" && <><circle cx="14" cy="14" r="9" /><path d="M11 9V2h6v7" /></>}
    {piece === "t" && <path d="M4 4h20v20H4zM9 9h10v10H9z" />}
    {piece === "b" && <path d="M8 2v24M20 2v24M8 5h12M8 10h12M8 15h12M8 20h12" />}
  </svg>;
}

export function BaseEditor({ value, onSave }: { value: Plans; onSave: (plans: Plans) => void }) {
  const [slot, setSlot] = useState(Math.max(0, value.active));
  const [slots, setSlots] = useState(value.slots);
  const [piece, setPiece] = useState<Piece>("w");
  const [error, setError] = useState("");
  const plan = slots[slot];
  const count = plan.replace(/\./g, "").length;
  function edit(next: string) {
    if (!validPlan(next)) return setError("Лимит — 12 построек. Убери одну повторным нажатием.");
    setError("");
    setSlots(slots.map((item, i) => i === slot ? next : item));
  }
  function save(active: number) {
    const next = { active, slots };
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch { setError("Браузер не разрешил сохранить шаблон."); return; }
    onSave(next);
  }
  return <div className="planner">
    <div className="tabs">{slots.map((item, i) =>
      <button key={i} aria-pressed={slot === i} onClick={() => { setSlot(i); setError(""); }}>
        База {i + 1}{item !== EMPTY ? " •" : ""}
      </button>)}</div>
    <p>Выбери постройку и коснись клетки. Повторное нажатие убирает её. Соперники получат такую же базу.</p>
    <div className="piece-row">{(Object.keys(PIECES) as Piece[]).map(key =>
      <button key={key} onClick={() => setPiece(key)} aria-pressed={piece === key}>
        <PieceIcon piece={key} />{PIECES[key][2]}
      </button>)}</div>
    <div className="plan-board">
      <div className="plan-meta"><span>↑ Центр арены</span><span>{count} / {LIMIT}</span></div>
      <div className="cells">{plan.split("").map((cell, i) => <button key={i}
        aria-label={`Ряд ${1 + Math.floor(i / COLS)}, клетка ${1 + i % COLS}, ${cell === "." ? "пусто" : PIECES[cell as Piece][2]}`}
        data-filled={cell !== "."} onClick={() => edit(plan.slice(0, i) + (cell === piece ? "." : piece) + plan.slice(i+1))}>
        {cell !== "." && <PieceIcon piece={cell} />}
      </button>)}</div>
      <div className="plan-meta"><span>Точка старта</span><span>8 м / клетка</span></div>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="two"><button onClick={() => edit(autoBase())}>Автозастройка</button>
      <button onClick={() => edit(EMPTY)}>Очистить сетку</button></div>
    <button className="primary wide" disabled={!count} onClick={() => save(slot)}>Сохранить и выбрать базу {slot+1}</button>
    <button className="wide" onClick={() => save(-1)}>Случайная база каждый раунд</button>
  </div>;
}

export function Avatar({ seed }: { seed: number }) {
  const c = outfit(seed);
  return <svg className="avatar" viewBox="0 0 108 124" aria-hidden="true">
    <ellipse cx="54" cy="115" rx="40" ry="5" fill="#1e1f1c" opacity=".12"/>
    {[31,58].map(x=><g key={x}>
      <rect x={x} y="83" width="19" height="30" rx="8" fill={c.pants}/>
      <rect x={x-2} y="104" width="23" height="12" rx="5" fill="#232421"/>
    </g>)}
    <path d="M17 81Q19 49 53 54Q88 49 91 81" stroke={c.jacket} strokeWidth="17" fill="none"/>
    {[16,92].map(cx=><circle key={cx} cx={cx} cy="83" r="10" fill={c.mitten}/>)}
    <rect x="26" y="49" width="56" height="48" rx="17" fill={c.jacket}/>
    <path d="M54 56v40M28 75h52M28 86h52" stroke="#1E1F1C" strokeWidth="2" opacity=".23"/>
    <rect x="24" y="48" width="60" height="14" rx="7" fill={c.scarf}/>
    <rect x="66" y="54" width="12" height="23" rx="4" fill={c.scarf}/>
    <circle cx="54" cy="33" r="23" fill={c.skin}/>
    <path d="M28 29a26 22 0 0 1 52 0z" fill={c.hat}/>
    <circle cx="54" cy="8" r="7" fill={c.pom}/>
    <rect x="25" y="22" width="58" height="10" rx="5" fill={c.scarf}/>
    <rect x="30" y="31" width="48" height="16" rx="7" fill="#232421"/>
    <rect x="34" y="34" width="40" height="9" rx="4" fill="#64ade1"/>
    <path d="m44 34-7 9m17-9-7 9" stroke="white" strokeWidth="4" opacity=".5"/>
  </svg>;
}

export interface Profile { name: string; suit: number }
export function OutfitPanel({ profile, update }: { profile: Profile; update: (p: Partial<Profile>) => void }) {
  return <div className="outfit">
    <Avatar seed={profile.suit} />
    <div><label>Ник игрока<input maxLength={18} value={profile.name} placeholder="Введи ник" onChange={e => update({name:e.target.value})} /></label>
    <div className="swatches">{SUITS.map((s,i)=><button key={i} aria-label={s.label} aria-pressed={profile.suit===i} style={{backgroundColor:s.jacket}} onClick={()=>update({suit:i})}/>)}</div>
    <button className="shuffle" onClick={()=>update({ suit: SUITS.length + Math.floor(Math.random()*900000000) })}><Icon name="rotate" className="size-4"/>Новый скин</button>
    </div>
  </div>;
}
