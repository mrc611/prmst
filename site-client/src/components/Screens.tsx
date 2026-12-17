import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Minus, Plus, RotateCcw, Sparkles } from 'lucide-react';
import { MATERIALS, MODELS, SPECS, formatRub, type MachineModel } from '../data/laserData';
import { Logo } from './Navbar';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const SHELL = 'w-full h-full max-w-[1280px] mx-auto px-5 sm:px-10 pt-20 sm:pt-24 pb-10 flex flex-col';
const EYEBROW = 'text-[11px] uppercase tracking-[0.2em] font-semibold text-ps-accent';

/* ───────────────────────── CATALOG ───────────────────────── */
export const CatalogScreen: React.FC<{ onOpen: (id: string) => void; selectedId: string }> = ({ onOpen, selectedId }) => {
  const [filter, setFilter] = useState<'all' | 'mid' | 'high'>('all');
  const list = MODELS.filter((m) => filter === 'all' || (filter === 'mid' ? m.power <= 6 : m.power >= 12));

  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain bg-ps-bg/97 backdrop-blur-[2px]">
      <div className={SHELL}>
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className={EYEBROW}>Каталог / 01</div>
            <h2 className="mt-2 text-[38px] sm:text-[54px] font-bold leading-[1.02] tracking-[-0.04em]">Лазерные станки PS Fiber</h2>
            <p className="mt-3 text-ps-muted text-[15px] max-w-[520px]">Шесть комплектаций: от листов 3×1,5 м до 6×2,5 м. Выберите модель, чтобы открыть карточку с характеристиками.</p>
          </div>
          <div className="flex gap-2">
            {([['all', 'Все'], ['mid', 'до 6 кВт'], ['high', 'от 12 кВт']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)}
                className={`h-10 px-4 rounded-full text-[13px] font-medium border cursor-pointer transition-colors ${filter === k ? 'bg-ps-ink text-white border-ps-ink' : 'border-ps-line hover:border-ps-ink/50'}`}>{l}</button>
            ))}
          </div>
        </div>

        <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pb-6">
          {list.map((m) => {
            const on = m.id === selectedId;
            return (
              <button key={m.id} onClick={() => onOpen(m.id)}
                className={`option-card group text-left p-5 rounded-2xl border cursor-pointer hover:shadow-lg ${on ? 'border-ps-accent bg-white' : 'border-ps-line bg-ps-card hover:border-ps-ink/40'}`}>
                <div className="flex justify-between items-start">
                  <span className="text-[12px] text-ps-muted">{m.field} мм</span>
                  {m.tag && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-ps-accent/12 text-ps-accent">{m.tag}</span>}
                </div>
                <div className="mt-5 text-[19px] font-bold tracking-[-0.02em]">{m.name}</div>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="text-[42px] font-bold tracking-[-0.05em] leading-none">{m.power}</span>
                  <span className="text-[13px] text-ps-muted">кВт · {m.accel}</span>
                </div>
                <div className="mt-5 pt-3 border-t border-ps-line flex justify-between items-center">
                  <span className="text-[14px] font-semibold">от {formatRub(m.price)}</span>
                  <span className="w-8 h-8 rounded-full border border-ps-line group-hover:bg-ps-accent group-hover:border-ps-accent group-hover:text-white flex items-center justify-center transition-colors">
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        <div className="mt-auto pt-3 border-t border-ps-line flex justify-between text-[12px] text-ps-muted">
          <span>Листайте вниз — следующий экран откроет карточку модели</span>
          <span className="font-mono-tech">01 / 04</span>
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── PRODUCT ───────────────────────── */
const GALLERY = [
  { src: './images/laser-table.jpg', alt: 'Сменный стол-шаттл' },
  { src: './images/laser-head.jpg', alt: 'Режущая голова' },
  { src: './images/laser-parts.jpg', alt: 'Готовые детали' },
];

export const ProductScreen: React.FC<{ model: MachineModel; onSelect: () => void; onBack: () => void; onContact: () => void }> = ({ model, onSelect, onBack, onContact }) => {
  const [photo, setPhoto] = useState(0);
  const [tab, setTab] = useState<'specs' | 'equipment'>('specs');

  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain bg-gradient-to-r from-ps-bg via-ps-bg/95 to-ps-bg/35 backdrop-blur-[1px]">
      <div className={SHELL}>
        <div className="flex items-center gap-4 text-[13px] text-ps-muted">
          <button onClick={onBack} className="inline-flex items-center gap-1.5 hover:text-ps-accent cursor-pointer"><ArrowLeft className="w-3.5 h-3.5" />Каталог</button>
          <span>/</span><span>Лазерное оборудование</span><span>/</span><span className="text-ps-ink">{model.name}</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_0.85fr] gap-8 mt-5">
          <div className="max-w-[620px]">
            <div className={EYEBROW}>Карточка товара / 02</div>
            <h2 className="mt-2 text-[38px] sm:text-[52px] font-bold leading-[1.02] tracking-[-0.04em]">{model.name}</h2>
            <p className="mt-2 text-[19px] text-ps-muted">Мощность {model.power} кВт · поле {model.field} мм</p>

            <div className="mt-5 aspect-[16/8] max-h-[270px] rounded-2xl overflow-hidden bg-ps-ink/5 relative">
              <img src={GALLERY[photo].src} alt={GALLERY[photo].alt} className="w-full h-full object-cover" />
              <span className="absolute bottom-3 left-3 bg-white/90 backdrop-blur rounded-full px-3 py-1 text-[12px] font-mono-tech">{photo + 1} / {GALLERY.length}</span>
              <div className="absolute bottom-3 right-3 flex gap-1.5">
                {GALLERY.map((g, i) => (
                  <button key={g.src} onClick={() => setPhoto(i)} aria-label={g.alt}
                    className={`w-10 h-10 rounded-lg overflow-hidden border-2 cursor-pointer ${photo === i ? 'border-ps-accent' : 'border-white'}`}>
                    <img src={g.src} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <button onClick={onContact} className="inline-flex h-12 items-center px-6 rounded-xl bg-ps-accent hover:bg-ps-accent-hover text-white font-semibold text-[14px] transition-colors cursor-pointer">Оставить заявку</button>
              <button onClick={onSelect} className="inline-flex h-12 items-center px-6 rounded-xl border border-ps-ink/20 hover:border-ps-ink font-semibold text-[14px] cursor-pointer">Собрать свою комплектацию</button>
            </div>
          </div>

          <div className="self-start bg-ps-card/95 border border-ps-line rounded-2xl p-5 sm:p-6">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-[12px] text-ps-muted">Цена, ориентир</div>
                <div className="text-[30px] sm:text-[36px] font-bold tracking-[-0.04em] leading-none mt-1">{formatRub(model.price)}</div>
              </div>
              <span className="text-[11px] px-2.5 py-1 rounded-full bg-ps-ink/5 text-ps-muted">Под заказ</span>
            </div>
            <div className="mt-5 flex gap-1 border-b border-ps-line">
              {([['specs', 'Характеристики'], ['equipment', 'В комплекте']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`pb-2.5 px-1 mr-4 text-[13px] font-semibold border-b-2 -mb-px cursor-pointer ${tab === k ? 'border-ps-accent text-ps-ink' : 'border-transparent text-ps-muted'}`}>{l}</button>
              ))}
            </div>
            {tab === 'specs' ? (
              <div className="mt-2">
                {SPECS.slice(0, 7).map((s) => (
                  <div key={s.label} className="flex justify-between gap-4 py-2 border-b border-ps-line text-[12.5px]">
                    <span className="text-ps-muted">{s.label}</span><span className="font-medium text-right">{s.value}</span>
                  </div>
                ))}
              </div>
            ) : (
              <ul className="mt-3 space-y-2.5 text-[13px]">
                {['Источник IPG / Raycus', 'Режущая голова с автофокусом', 'Сменный стол-шаттл', 'ЧПУ Cypcut с сенсорным экраном', 'Охлаждающий агрегат и пылеудаление', 'Комплект сопл и инструмента'].map((x) => (
                  <li key={x} className="flex items-center gap-2.5"><Check className="w-4 h-4 text-ps-accent shrink-0" />{x}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="mt-auto pt-5 border-t border-ps-line flex justify-between text-[12px] text-ps-muted">
          <span>Следующий экран — подбор станка по вашим задачам</span><span className="font-mono-tech">02 / 04</span>
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── ONE-SCREEN SELECTOR ───────────────────────── */
type Answers = { material: string; thickness: string; field: string; volume: string };

const QUESTIONS: Array<{
  key: keyof Answers;
  q: string;
  hint: string;
  options: Array<{ label: string; sub: string; value: string }>;
}> = [
  {
    key: 'material', q: 'Что планируете резать?', hint: 'От материала зависит максимальная толщина и нужен ли кислород.',
    options: [
      { label: 'Сталь', sub: 'до 40 мм', value: 'steel' },
      { label: 'Нержавейка', sub: 'до 25 мм', value: 'stainless' },
      { label: 'Алюминий', sub: 'до 20 мм', value: 'aluminum' },
      { label: 'Латунь, медь', sub: 'до 12 мм', value: 'nonferrous' },
    ],
  },
  {
    key: 'thickness', q: 'Какая толщина металла?', hint: 'Укажите максимальную толщину, которую нужно резать.',
    options: [
      { label: 'До 3 мм', sub: 'тонкий лист', value: 'thin' },
      { label: '3–10 мм', sub: 'универсальный диапазон', value: 'medium' },
      { label: '10–20 мм', sub: 'толстый лист', value: 'thick' },
      { label: '20 мм и более', sub: 'тяжёлый режим', value: 'heavy' },
    ],
  },
  {
    key: 'field', q: 'Какой размер заготовки?', hint: 'Рабочее поле должно быть больше вашего листа.',
    options: [
      { label: '1500 × 3000', sub: 'стандартный лист', value: '3015' },
      { label: '2000 × 4000', sub: 'крупный лист', value: '4020' },
      { label: '2500 × 6000', sub: 'длинный лист', value: '6025' },
    ],
  },
  {
    key: 'volume', q: 'Какой объём производства?', hint: 'При постоянной загрузке важны скорость и надёжность.',
    options: [
      { label: 'Единичные заказы', sub: 'прототипы', value: 'single' },
      { label: 'Серия', sub: 'десятки деталей', value: 'series' },
      { label: 'Непрерывно', sub: 'смена в смену', value: 'flow' },
    ],
  },
];

function computeRecommendation(a: Answers): MachineModel {
  const matPower: Record<string, number> = { steel: 4, stainless: 6, aluminum: 8, nonferrous: 10 };
  const thickPower: Record<string, number> = { thin: 3, medium: 6, thick: 12, heavy: 20 };
  const volumeAdd: Record<string, number> = { single: 0, series: 2, flow: 4 };
  const fieldValue: Record<string, string> = { '3015': '3000 × 1500', '4020': '4000 × 2000', '6025': '6000 × 2500' };
  const need = Math.max(thickPower[a.thickness] ?? 3, (matPower[a.material] ?? 4) + (volumeAdd[a.volume] ?? 0));
  const code = fieldValue[a.field] ?? fieldValue['3015'];
  const candidates = MODELS.filter((m) => m.field === code && m.power >= need);
  const pool = candidates.length ? candidates : MODELS.filter((m) => m.power >= need);
  return pool.sort((x, y) => x.price - y.price)[0] ?? MODELS[0];
}

export const SelectorScreen: React.FC<{ onProduct: (id: string) => void; onPhase: (p: number) => void }> = ({ onProduct, onPhase }) => {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Answers>({ material: '', thickness: '', field: '', volume: '' });
  const result = useMemo(() => computeRecommendation(answers), [answers]);

  const answer = (qIndex: number, value: string) => {
    const q = QUESTIONS[qIndex];
    setAnswers((prev) => ({ ...prev, [q.key]: value }));
    setStep(qIndex + 1);
    onPhase(qIndex === 1 ? 0.5 : 0.05);
  };

  const reset = () => {
    setStep(0);
    setAnswers({ material: '', thickness: '', field: '', volume: '' });
    onPhase(0.05);
  };

  const layers = [...QUESTIONS.map((_, i) => i), 4];

  return (
    <div className="absolute inset-0 overflow-hidden bg-ps-bg/96 backdrop-blur-[2px]">
      <div className="w-full h-full max-w-[1280px] mx-auto px-5 sm:px-10 pt-20 sm:pt-24 pb-10 flex flex-col">
        <div className="flex items-end justify-between gap-4 shrink-0">
          <div>
            <div className={EYEBROW}>Подбор станка / 03</div>
            <h2 className="mt-2 text-[34px] sm:text-[48px] font-bold leading-[1.04] tracking-[-0.04em]">Подберём модель за 4 вопроса</h2>
          </div>
          <button onClick={reset} className="hidden sm:inline-flex items-center gap-2 h-10 px-4 rounded-full border border-ps-line text-[13px] hover:border-ps-ink cursor-pointer"><RotateCcw className="w-3.5 h-3.5" />Начать заново</button>
        </div>

        <div className="mt-6 flex gap-2 shrink-0">
          {QUESTIONS.map((q, i) => (
            <div key={q.key} className="flex-1">
              <div className={`h-1 rounded-full transition-colors duration-[var(--dur-ui)] ${step > i ? 'bg-ps-accent' : step === i ? 'bg-ps-ink' : 'bg-ps-line'}`} />
              <div className={`mt-2 text-[11px] transition-colors ${step >= i ? 'text-ps-ink' : 'text-ps-muted'}`}>{i + 1}. {q.key === 'material' ? 'Материал' : q.key === 'thickness' ? 'Толщина' : q.key === 'field' ? 'Поле' : 'Объём'}</div>
            </div>
          ))}
        </div>

        {/* Cards fall through each other inside a single viewport */}
        <div className="relative flex-1 mt-5" style={{ perspective: '1200px', transformStyle: 'preserve-3d' }}>
          {layers.map((i) => {
            const d = step - i;
            const style: React.CSSProperties = {
              transform: d > 0
                ? `translateY(${d * 42}vh) scale(${1 - Math.min(d, 3) * 0.14}) rotateX(${Math.min(d, 3) * 30}deg)`
                : `translateY(${-d * 55}vh) scale(${0.9 + (1 + Math.max(d, -1)) * 0.1})`,
              opacity: d > 0 ? Math.max(0, 1 - d * 1.2) : d === 0 ? 1 : 0,
              zIndex: 20 - i,
              pointerEvents: d === 0 ? 'auto' : 'none',
              transition: 'transform var(--dur-long) var(--spring-soft), opacity var(--dur-ui) var(--ease)',
              transformOrigin: '50% 100%',
            };
            const isResult = i === 4;
            const q = QUESTIONS[i];
            return (
              <div key={i} className="absolute inset-0 flex items-center justify-center" style={style}>
                <div className="w-full max-w-[760px] bg-ps-card/95 border border-ps-line rounded-[24px] p-6 sm:p-8 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.25)]">
                  {!isResult && q && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="font-mono-tech text-[12px] text-ps-accent">ВОПРОС {String(i + 1).padStart(2, '0')} / 04</span>
                        <span className="text-[12px] text-ps-muted">{Object.values(answers).filter(Boolean).length} ответов дано</span>
                      </div>
                      <h3 className="mt-4 text-[26px] sm:text-[36px] font-bold tracking-[-0.03em] leading-[1.1]">{q.q}</h3>
                      <p className="mt-2 text-[13px] sm:text-[14px] text-ps-muted">{q.hint}</p>
                      <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {q.options.map((o) => (
                          <button key={o.value} onClick={() => answer(i, o.value)}
                            className="group flex items-center justify-between gap-3 min-h-[58px] px-4 py-3 rounded-xl border border-ps-line bg-white/60 text-left hover:border-ps-accent hover:bg-ps-accent/5 cursor-pointer transition-colors">
                            <span><span className="block text-[15px] font-semibold">{o.label}</span><span className="block text-[12px] text-ps-muted">{o.sub}</span></span>
                            <ArrowRight className="w-4 h-4 text-ps-muted group-hover:text-ps-accent transition-colors" />
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {isResult && (
                    <>
                      <div className="flex items-center gap-2 text-ps-accent"><Sparkles className="w-4 h-4" /><span className="text-[12px] font-semibold uppercase tracking-[0.15em]">Подбор завершён</span></div>
                      <h3 className="mt-3 text-[26px] sm:text-[34px] font-bold tracking-[-0.03em] leading-[1.1]">Вам подходит {result.name}</h3>
                      <p className="mt-1 text-[14px] text-ps-muted">{result.power} кВт · рабочее поле {result.field} мм · ускорение {result.accel}</p>
                      <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {[
                          ['Материал', MATERIALS.find((m) => m.id === answers.material)?.name ?? 'Сталь'],
                          ['Толщина', answers.thickness === 'thin' ? 'до 3 мм' : answers.thickness === 'medium' ? '3–10 мм' : answers.thickness === 'thick' ? '10–20 мм' : '20+ мм'],
                          ['Поле', answers.field.replace('3015', '3×1,5 м').replace('4020', '4×2 м').replace('6025', '6×2,5 м')],
                          ['Режим', answers.volume === 'single' ? 'Единицы' : answers.volume === 'series' ? 'Серия' : 'Поток'],
                        ].map(([k, v]) => (
                          <div key={k} className="bg-white/70 rounded-xl p-3 border border-ps-line">
                            <div className="text-[10px] uppercase tracking-wider text-ps-muted">{k}</div>
                            <div className="mt-1 text-[13px] font-semibold leading-tight">{v}</div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-5 flex flex-wrap items-center gap-3">
                        <button onClick={() => onProduct(result.id)} className="inline-flex h-12 px-6 rounded-xl bg-ps-accent hover:bg-ps-accent-hover text-white font-semibold text-[14px] items-center gap-2 cursor-pointer transition-colors">Открыть карточку <ArrowRight className="w-4 h-4" /></button>
                        <button onClick={reset} className="inline-flex h-12 px-6 rounded-xl border border-ps-ink/20 font-semibold text-[14px] items-center cursor-pointer">Подобрать заново</button>
                        <span className="ml-auto text-[20px] font-bold">от {formatRub(result.price)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="shrink-0 pt-3 border-t border-ps-line flex justify-between text-[12px] text-ps-muted">
          <span>Ответьте на вопрос — карточка уйдёт вниз, и появится следующая</span><span className="font-mono-tech">03 / 04</span>
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── CONTACT / LEAD ───────────────────────── */
export const ContactScreen: React.FC<{ preset: string }> = ({ preset }) => {
  const [sent, setSent] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', comment: '' });
  const [power, setPower] = useState(6);
  const [thick, setThick] = useState(3);

  const speed = clamp((MATERIALS[0].k * Math.pow(power, 0.85)) / Math.pow(thick, 1.3), 0.5, 60);

  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain bg-ps-bg/98 backdrop-blur-[2px]">
      <div className={SHELL}>
        <div className={EYEBROW}>Финал сюжета / 04 — начало вашего производства</div>
        <h2 className="mt-2 text-[36px] sm:text-[50px] font-bold leading-[1.03] tracking-[-0.04em]">Дальше — ваша история</h2>
        <p className="mt-3 text-[15px] text-ps-muted max-w-[600px]">
          История станка заканчивается первым резом — дальше начинается ваша: сервис, запчасти со склада и инженер на связи.
          Оставьте контакты, проверим задачу на тестовой резке и пришлём точный расчёт.
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_0.9fr] gap-5 mt-6">
          <div className="bg-ps-dark text-white rounded-2xl p-6 sm:p-7">
            {sent ? (
              <div className="h-full flex flex-col justify-center">
                <CheckCircle2 className="w-10 h-10 text-ps-accent" />
                <h3 className="mt-4 text-[26px] font-bold">Заявка принята</h3>
                <p className="mt-2 text-white/60">Спасибо, {form.name || 'коллега'}! Мы позвоним по номеру {form.phone}.</p>
                <button onClick={() => setSent(false)} className="mt-6 self-start h-10 px-4 rounded-xl border border-white/20 text-[13px] cursor-pointer">Отправить ещё</button>
              </div>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); setSent(true); }} className="space-y-3">
                <div className="h-12 px-4 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between text-[13px]">
                  <span className="text-white/50">Модель</span><span className="font-medium">{preset || 'Подберём вместе'}</span>
                </div>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ваше имя"
                  className="w-full h-12 px-4 rounded-xl bg-white/5 border border-white/10 focus:border-ps-accent outline-none text-[14px] placeholder:text-white/35" />
                <input required type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+7 (___) ___-__-__"
                  className="w-full h-12 px-4 rounded-xl bg-white/5 border border-white/10 focus:border-ps-accent outline-none text-[14px] placeholder:text-white/35" />
                <textarea rows={2} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} placeholder="Материал, толщина, объём"
                  className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 focus:border-ps-accent outline-none text-[14px] placeholder:text-white/35 resize-none" />
                <button type="submit" className="w-full h-12 rounded-xl bg-ps-accent hover:bg-ps-accent-hover font-semibold text-[14px] cursor-pointer transition-colors">Отправить заявку</button>
                <p className="text-[11px] text-white/40">Отправляя форму, вы соглашаетесь с политикой обработки данных.</p>
              </form>
            )}
          </div>

          <div className="bg-ps-card/95 border border-ps-line rounded-2xl p-6 sm:p-7">
            <div className="text-[12px] text-ps-muted">Быстрый расчёт скорости</div>
            <div className="mt-4 text-[13px]">Мощность</div>
            <div className="mt-2 flex gap-2">
              {[3, 6, 12, 20].map((p) => (
                <button key={p} onClick={() => setPower(p)} className={`flex-1 h-10 rounded-lg text-[13px] font-semibold border cursor-pointer ${power === p ? 'bg-ps-ink text-white border-ps-ink' : 'border-ps-line'}`}>{p} кВт</button>
              ))}
            </div>
            <div className="mt-5 flex items-center justify-between text-[13px]"><span className="text-ps-muted">Толщина стали</span><span className="font-mono-tech text-[16px] font-semibold">{thick} мм</span></div>
            <div className="mt-2 flex items-center gap-3">
              <button onClick={() => setThick((v) => clamp(v - 0.5, 0.5, 25))} aria-label="Уменьшить" className="w-9 h-9 rounded-full border border-ps-line flex items-center justify-center cursor-pointer"><Minus className="w-3.5 h-3.5" /></button>
              <input type="range" min={0.5} max={25} step={0.5} value={thick} onChange={(e) => setThick(+e.target.value)} className="ps-slider flex-1" />
              <button onClick={() => setThick((v) => clamp(v + 0.5, 0.5, 25))} aria-label="Увеличить" className="w-9 h-9 rounded-full border border-ps-line flex items-center justify-center cursor-pointer"><Plus className="w-3.5 h-3.5" /></button>
            </div>
            <div className="mt-6 rounded-xl bg-ps-dark text-white p-5">
              <div className="text-[12px] text-white/50">Ориентировочная скорость резки</div>
              <div className="mt-1 text-[42px] font-bold tracking-[-0.04em] leading-none">{speed.toFixed(1)} <span className="text-[16px] font-normal text-white/50">м/мин</span></div>
            </div>
            <div className="mt-4 text-[11px] leading-relaxed text-ps-muted">Точный режим подбирает технолог по вашему чертежу. Калькулятор даёт ориентир.</div>
          </div>
        </div>

        <div className="mt-auto pt-6">
          <div className="border-t border-ps-line pt-5 grid grid-cols-1 sm:grid-cols-3 gap-5 text-[13px]">
            <div className="text-ps-ink"><Logo /><p className="mt-3 text-ps-muted max-w-[230px]">Металлообрабатывающее оборудование с поставкой и сервисом по России.</p></div>
            <div><div className="text-ps-muted mb-1.5">Контакты</div><a href="tel:+78000000000" className="font-semibold text-[17px]">8 800 000-00-00</a><div className="text-ps-muted mt-1">info@prime-stanki.ru</div></div>
            <div><div className="text-ps-muted mb-1.5">Шоурум</div><div>Москва, ул. Промышленная, 12</div><div className="text-ps-muted">Пн–Пт 9:00–19:00</div></div>
          </div>
          <div className="mt-5 flex justify-between text-[11px] text-ps-muted"><span>© 2026 Прайм Станки</span><span>Не является публичной офертой</span></div>
        </div>
      </div>
    </div>
  );
};
