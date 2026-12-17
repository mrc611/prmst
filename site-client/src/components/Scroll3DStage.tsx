import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Compass, Lock, Minus, Plus, RotateCcw } from 'lucide-react';
import { sceneHover, sceneOrbit, sceneReset, sceneZoom, subscribeTelemetry } from '../three/sceneApi';
import { LaserPartId, PART_CALLOUTS, SCROLL_CHAPTERS } from '../data/laserData';

interface Props {
  stageRef: React.RefObject<HTMLDivElement | null>;
  onProgress: (p: number) => void;
  onJumpToChapter: (anchor: number) => void;
  onOpenSelector: () => void;
  onOpenCatalog: () => void;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function alpha(p: number, a: number, b: number, c: number, d: number) {
  if (p <= a || p >= d) return 0;
  const s = (t: number) => t * t * (3 - 2 * t);
  if (p < b) return s((p - a) / (b - a));
  if (p > c) return s(1 - (p - c) / (d - c));
  return 1;
}

export const Scroll3DStage: React.FC<Props> = ({ stageRef, onProgress, onJumpToChapter, onOpenSelector, onOpenCatalog }) => {
  const [orbit, setOrbit] = useState(false);
  const [hovered, setHovered] = useState<LaserPartId>(null);
  const [chapter, setChapter] = useState(0);
  const [ui, setUi] = useState(0);

  const xRef = useRef<HTMLSpanElement | null>(null);
  const yRef = useRef<HTMLSpanElement | null>(null);
  const zRef = useRef<HTMLSpanElement | null>(null);
  const pwrRef = useRef<HTMLSpanElement | null>(null);
  const spdRef = useRef<HTMLSpanElement | null>(null);
  const cutBar = useRef<HTMLDivElement | null>(null);
  const cutPct = useRef<HTMLSpanElement | null>(null);
  const exBar = useRef<HTMLDivElement | null>(null);
  const exPct = useRef<HTMLSpanElement | null>(null);
  const scrubFill = useRef<HTMLDivElement | null>(null);
  const lastCh = useRef(0);
  const lastUi = useRef(-1);

  useEffect(() => subscribeTelemetry((t) => {
    if (xRef.current) xRef.current.textContent = t.x.toFixed(1).padStart(7, '0');
    if (yRef.current) yRef.current.textContent = t.y.toFixed(1).padStart(7, '0');
    if (zRef.current) zRef.current.textContent = t.z.toFixed(1).padStart(6, '0');
    if (pwrRef.current) pwrRef.current.textContent = t.power ? `${t.power.toFixed(1)} кВт` : 'ожидание';
    if (spdRef.current) spdRef.current.textContent = `${t.speed.toFixed(1)} м/мин`;
    const c = Math.round(t.cutProgress * 100);
    if (cutBar.current) cutBar.current.style.width = `${c}%`;
    if (cutPct.current) cutPct.current.textContent = `${c}%`;
    const e = Math.round(t.exchangeProgress * 100);
    if (exBar.current) exBar.current.style.width = `${e}%`;
    if (exPct.current) exPct.current.textContent = `${e}%`;
    if (scrubFill.current) scrubFill.current.style.height = `${t.progress * 100}%`;
    if (t.activeChapter !== lastCh.current) {
      lastCh.current = t.activeChapter;
      setChapter(t.activeChapter);
    }
    if (Math.abs(t.progress - lastUi.current) > 0.0008) {
      lastUi.current = t.progress;
      setUi(t.progress);
    }
  }), []);

  useEffect(() => {
    const onScroll = () => {
      const el = stageRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const p = clamp(-r.top / Math.max(1, el.offsetHeight - window.innerHeight), 0, 1);
      onProgress(p);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [stageRef, onProgress]);

  useEffect(() => sceneOrbit(orbit), [orbit]);
  useEffect(() => sceneHover(hovered), [hovered]);

  const a1 = alpha(ui, -0.1, 0, 0.12, 0.19);
  const a2 = alpha(ui, 0.2, 0.26, 0.37, 0.42);
  const a3 = alpha(ui, 0.415, 0.455, 0.5, 0.545);
  const a4 = alpha(ui, 0.545, 0.595, 0.825, 0.87);
  const a5 = alpha(ui, 0.86, 0.91, 1.05, 1.1);
  const dim = orbit ? 0.1 : 1;
  const pe = (a: number) => (a > 0.45 && !orbit ? 'auto' : 'none') as React.CSSProperties['pointerEvents'];

  const Eyebrow = ({ n, text, hideOnMobile }: { n: string; text: string; hideOnMobile?: boolean }) => (
    <div className={`${hideOnMobile ? 'hidden sm:flex' : 'flex'} items-center gap-2.5 mb-4`}>
      <span className="font-mono-tech text-[11px] text-ps-accent">{n}</span>
      <span className="w-6 h-px bg-ps-ink/25" />
      <span className="text-[11px] uppercase tracking-[0.18em] text-ps-muted font-medium">{text}</span>
    </div>
  );

  const Scrim = ({ side = 'left' }: { side?: 'left' | 'right' }) => (
    <span
      aria-hidden="true"
      className={`absolute -inset-x-8 -inset-y-6 -z-10 rounded-[3rem] blur-2xl ${
        side === 'right' ? 'bg-gradient-to-l' : 'bg-gradient-to-r'
      } from-ps-bg via-ps-bg/70 to-transparent`}
    />
  );

  return (
    <section id="stage" ref={stageRef} className="relative h-[560vh]" aria-label="Праймстанки — от задачи до готовой детали">
      <div className="sticky top-0 h-screen w-full overflow-hidden">

        {/* Orbit controls */}
        <div className="absolute top-24 right-5 sm:right-8 z-30 flex items-center gap-2">
          {orbit && (
            <div className="hidden sm:flex items-center gap-0.5 bg-ps-card/90 backdrop-blur border border-ps-line rounded-full p-1">
              {[
                { i: <Plus className="w-3.5 h-3.5" />, f: () => sceneZoom(-1.5), l: 'Приблизить' },
                { i: <Minus className="w-3.5 h-3.5" />, f: () => sceneZoom(1.5), l: 'Отдалить' },
                { i: <RotateCcw className="w-3.5 h-3.5" />, f: () => sceneReset(), l: 'Сбросить' },
              ].map((b) => (
                <button key={b.l} aria-label={b.l} onClick={b.f} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-ps-ink hover:text-white transition-colors cursor-pointer">
                  {b.i}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => setOrbit((v) => !v)}
            className={`inline-flex items-center gap-2 h-10 px-4 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
              orbit ? 'bg-ps-accent text-white' : 'bg-ps-card/90 backdrop-blur border border-ps-line text-ps-ink hover:border-ps-ink'
            }`}
          >
            {orbit ? <Lock className="w-3.5 h-3.5" /> : <Compass className="w-3.5 h-3.5 text-ps-accent" />}
            {orbit ? 'Выйти из осмотра' : 'Осмотр 360°'}
          </button>
        </div>

        {/* Chapter overlays */}
        <div className="pointer-events-none absolute inset-0 z-20 max-w-[1440px] mx-auto px-5 sm:px-8" style={{ opacity: dim }}>
          {/* 01 */}
          <div className="absolute left-5 sm:left-8 right-5 bottom-20 md:bottom-auto md:top-[max(13.5%,6.5rem)] max-w-[580px]"
            style={{ opacity: a1, transform: `translateY(${(1 - a1) * 18}px)`, pointerEvents: pe(a1) }}>
            <Scrim />
            <Eyebrow n="01" text="Металлообрабатывающее оборудование" hideOnMobile />
            <h1 className="text-[36px] sm:text-[46px] lg:text-[58px] font-bold leading-[1.05] tracking-[-0.035em] text-ps-ink max-w-[560px]">
              Точность. Мощность.<br />Ваше производство.
            </h1>
            <p className="mt-4 text-[14px] sm:text-[15px] leading-relaxed text-ps-muted max-w-[460px]">
              Подбираем станки под вашу задачу. Поставляем, запускаем и поддерживаем — от первой детали до серийного производства.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <button onClick={onOpenCatalog} className="inline-flex items-center gap-2 h-12 px-6 rounded-xl bg-ps-accent hover:bg-ps-accent-hover text-white font-semibold text-[15px] transition-colors cursor-pointer">
                Каталог оборудования <ArrowRight className="w-4 h-4" />
              </button>
              <button onClick={onOpenSelector} className="inline-flex items-center gap-2 h-12 px-6 rounded-xl border border-ps-ink/20 bg-ps-card/70 backdrop-blur hover:border-ps-ink text-ps-ink font-semibold text-[15px] transition-colors cursor-pointer">
                Подобрать станок <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            <div className="hero-plot mt-5 hidden sm:flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-[0.12em] text-ps-muted">
              <span className="text-ps-accent font-semibold">Сюжет:</span>
              <span>деталь</span><span className="text-ps-ink/25">→</span>
              <span>станок</span><span className="text-ps-ink/25">→</span>
              <span>запуск</span><span className="text-ps-ink/25">→</span>
              <span>сервис</span>
            </div>
          </div>

          {/* 02 */}
          <div className="absolute right-5 sm:right-16 lg:right-24 left-5 sm:left-auto bottom-16 md:bottom-auto md:top-1/2 md:-translate-y-1/2 max-w-[420px]"
            style={{ opacity: a2, transform: `translateY(${(1 - a2) * 18}px)`, pointerEvents: pe(a2) }}>
            <Scrim side="right" />
            <Eyebrow n="02" text="Конструкция" />
            <h2 className="text-[34px] sm:text-[46px] font-bold leading-[1.02] tracking-[-0.03em] text-ps-ink">
              Технология под вашу задачу
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ps-muted">
              От резки и гибки до токарной и фрезерной обработки — подбираем оборудование под материал, детали и объём производства.
              Наведите курсор на узел, чтобы подсветить его.
            </p>
            <div className="mt-5 hidden sm:block bg-ps-card/85 backdrop-blur border border-ps-line rounded-2xl overflow-hidden divide-y divide-ps-line">
              {PART_CALLOUTS.map((pt) => {
                const on = hovered === pt.id;
                return (
                  <button key={pt.id}
                    onMouseEnter={() => setHovered(pt.id)} onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(pt.id)} onBlur={() => setHovered(null)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors cursor-pointer ${on ? 'bg-ps-ink text-white' : 'hover:bg-white/60'}`}>
                    <span className="flex items-center gap-3">
                      <span className="font-mono-tech text-[11px] text-ps-accent">{pt.code}</span>
                      <span className="text-[14px] font-medium">{pt.name}</span>
                    </span>
                    <span className={`text-[12px] ${on ? 'text-white/60' : 'text-ps-muted'}`}>{pt.note}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 03 */}
          <div className="absolute right-5 sm:right-16 lg:right-24 left-5 sm:left-auto bottom-16 md:bottom-auto md:top-1/2 md:-translate-y-1/2 max-w-[400px]"
            style={{ opacity: a3, transform: `translateY(${(1 - a3) * 18}px)`, pointerEvents: pe(a3) }}>
            <Scrim side="right" />
            <Eyebrow n="03" text="Сменный стол" />
            <h2 className="text-[34px] sm:text-[46px] font-bold leading-[1.02] tracking-[-0.03em] text-ps-ink">
              Производство в движении
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ps-muted">
              Готовая деталь уезжает на обменном столе, а на её место встаёт свежий лист. Продумываем весь рабочий цикл и помогаем выбрать подходящий уровень автоматизации.
            </p>
            <div className="mt-5 bg-ps-card/85 backdrop-blur border border-ps-line rounded-2xl p-4">
              <div className="flex justify-between text-[13px] mb-2.5">
                <span className="text-ps-muted">Обмен паллет</span>
                <span ref={exPct} className="font-mono-tech text-ps-accent">0%</span>
              </div>
              <div className="h-1 rounded-full bg-ps-line overflow-hidden"><div ref={exBar} className="h-full bg-ps-accent" style={{ width: 0 }} /></div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[12px] text-ps-muted">
                <span>Загрузка заготовок</span>
                <span className="text-right">Непрерывный рабочий цикл</span>
              </div>
            </div>
          </div>

          {/* 04 */}
          <div className="absolute left-5 sm:left-8 right-5 sm:right-auto bottom-16 md:bottom-auto md:top-1/2 md:-translate-y-1/2 max-w-[400px]"
            style={{ opacity: a4, transform: `translateY(${(1 - a4) * 18}px)`, pointerEvents: pe(a4) }}>
            <Scrim />
            <Eyebrow n="04" text="Процесс резки" />
            <h2 className="text-[34px] sm:text-[46px] font-bold leading-[1.02] tracking-[-0.03em] text-ps-ink">
              Рез в реальном времени
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ps-muted">
              Портал ведёт голову вдоль листа, каретка — поперёк, а голова держит фокус по высоте. Свежий лист уже в работе — смотрите, как контур детали появляется в металле.
            </p>
            <div className="mt-5 bg-ps-dark text-white rounded-2xl p-4">
              <div className="flex items-center justify-between text-[12px] text-white/50 mb-3">
                <span className="flex items-center gap-2"><span className="w-1.5 h-1.5 rounded-full bg-ps-accent animate-pulse-dot" />Вырезаем деталь</span>
                <span ref={cutPct} className="font-mono-tech text-ps-accent">0%</span>
              </div>
              <div className="h-1 rounded-full bg-white/10 overflow-hidden"><div ref={cutBar} className="h-full bg-ps-accent" style={{ width: 0 }} /></div>
              <p className="mt-4 text-[12px] text-white/50">3D-сцена показывает принцип обработки. Параметры оборудования — в каталоге.</p>
            </div>
          </div>

          {/* 05 */}
          <div className="absolute left-5 sm:left-8 right-5 sm:right-auto bottom-16 md:bottom-auto md:top-1/2 md:-translate-y-1/2 max-w-[440px]"
            style={{ opacity: a5, transform: `translateY(${(1 - a5) * 18}px)`, pointerEvents: pe(a5) }}>
            <Scrim />
            <Eyebrow n="05" text="Сюжет: сервис" />
            <h2 className="text-[36px] sm:text-[50px] font-bold leading-[1.02] tracking-[-0.03em] text-ps-ink">
              История не заканчивается поставкой
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ps-muted">
              Монтаж и обучение операторов — начало совместной работы. Дальше — плановое обслуживание,
              запчасти со склада и инженер на связи, пока вы выполняете заказы.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button onClick={onOpenSelector} className="inline-flex items-center gap-2 h-12 px-6 rounded-xl bg-ps-ink hover:bg-ps-accent text-white font-semibold text-[15px] transition-colors cursor-pointer">
                Продолжить с подбора <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrubber */}
        <aside className="hidden sm:flex absolute right-5 sm:right-8 top-1/2 -translate-y-1/2 z-30">
          <div className="relative flex flex-col items-end gap-4 pr-5">
            <div className="absolute right-0 top-1 bottom-1 w-[2px] rounded bg-ps-ink/10">
              <div ref={scrubFill} className="w-full bg-ps-accent rounded" style={{ height: 0 }} />
            </div>
            {SCROLL_CHAPTERS.map((ch, i) => {
              const on = chapter === i;
              return (
                <button key={ch.id} onClick={() => onJumpToChapter(ch.anchor)} className="group relative flex items-center gap-2 cursor-pointer" aria-label={ch.shortLabel}>
                  <span className="pointer-events-none text-[12px] font-medium text-ps-ink opacity-0 group-hover:opacity-80 transition-opacity duration-[var(--dur-quick)]">{ch.shortLabel}</span>
                  <span className={`font-mono-tech text-[11px] ${on ? 'text-ps-accent' : 'text-ps-ink/35'}`}>{ch.index}</span>
                  <span className={`absolute -right-[25px] w-2.5 h-2.5 rounded-full transition-colors duration-[var(--dur-micro)] ${on ? 'bg-ps-accent' : 'bg-ps-bg border border-ps-ink/30'}`} />
                </button>
              );
            })}
          </div>
        </aside>

      </div>
    </section>
  );
};
