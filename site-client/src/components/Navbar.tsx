import { groupSeries } from '../data/catalog';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, LayoutGrid, Search, X } from 'lucide-react';
import { type CatalogData, productURL } from '../data/catalog';
import { examples, searchMachines, searchURL } from '../data/searchMachines';
import { formatRate, formatRateDate, useCbrRates, type CurrencyCode } from '../hooks/useCbrRates';

export type NavTarget = 'home' | 'catalog' | 'product' | 'select' | 'contact';

export interface Props {
  onNavigate: (target: NavTarget) => void;
  catalog?: CatalogData | null;
  home: boolean;
}

export const Logo: React.FC<{ className?: string }> = ({ className = '' }) => (
  <img src="/store/prime-logo.svg" alt="Праймстанки" width="166" height="50" className={`h-10 w-auto sm:h-12 ${className}`} />
);

const LINKS: Array<{ label: string; target: NavTarget }> = [
  { label: 'Главная', target: 'home' },
  { label: 'Каталог', target: 'catalog' },
  { label: 'Подбор станка', target: 'select' },
];

const CODES: CurrencyCode[] = ['USD', 'CNY'];

export const Navbar: React.FC<Props> = ({ onNavigate, catalog, home }) => {
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const search = useMemo(() => catalog && query.trim() ? searchMachines(catalog, query) : null, [catalog, query]);
  const matches = useMemo(() => search ? groupSeries(search.items).map(group => group[0]) : [], [search]);
  const rates = useCbrRates();
  const dateLabel = formatRateDate(rates.date);

  const rateTitle = (code: CurrencyCode) => {
    const r = rates[code];
    const name = code === 'USD' ? 'Доллар США' : 'Юань';
    const base = `${name}: ${formatRate(r.value)} ₽ (было ${formatRate(r.previous)} ₽)`;
    return rates.source === 'cbr'
      ? `Курс ЦБ РФ${dateLabel ? ` на ${dateLabel}` : ''} · ${base}`
      : `Курс ЦБ РФ недоступен. Показан ориентировочный курс · ${base}`;
  };

  const go = (t: NavTarget) => {
    setOpen(false);
    setSearchOpen(false);
    onNavigate(t);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
    searchRef.current?.blur();
  };

  useEffect(() => {
    const viewport = window.visualViewport;
    const dock = dockRef.current!;
    if (!viewport || !searchOpen) return;
    const followKeyboard = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      dock.style.setProperty('--keyboard', covered + 'px');
      dock.style.setProperty('--visible-height', viewport.height + 'px');
    };
    followKeyboard();
    viewport.addEventListener('resize', followKeyboard);
    viewport.addEventListener('scroll', followKeyboard);
    return () => {
      viewport.removeEventListener('resize', followKeyboard);
      viewport.removeEventListener('scroll', followKeyboard);
      dock.style.removeProperty('--keyboard');
      dock.style.removeProperty('--visible-height');
    };
  }, [searchOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        if (searchOpen) closeSearch();
        return;
      }
      if (event.key === '/' && !searchOpen && !document.getElementById('root')?.inert) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        event.preventDefault();
        searchRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen]);

  useEffect(() => {
    if (!open && !searchOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(event.target as Node)) {
        setOpen(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open, searchOpen]);

  return (
    <header className="fixed inset-x-0 top-0 z-[80] pointer-events-none">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-8 pt-4 flex items-start justify-between gap-3">
        <button onClick={() => go('home')} className="pointer-events-auto text-ps-ink pt-1 cursor-pointer bg-transparent border-0 p-0 transition-transform duration-[var(--dur-ui)] ease-[var(--spring-soft)] active:scale-95">
          <Logo />
        </button>
      </div>
      <div ref={dockRef} className="nav-dock pointer-events-auto fixed left-1/2 z-[80] w-[calc(100%-24px)] max-w-[780px] -translate-x-1/2 sm:w-[calc(100%-48px)]">
        {searchOpen && <div data-lenis-prevent role="region" aria-label="Подбор станков" className="nav-results animate-panel-in">
          {!query.trim() ? <>
            <p className="nav-prompt">Что вы планируете делать на станке?</p>
            <div className="task-examples">{examples.map(task =>
              <button key={task} type="button" onClick={() => { setQuery(task); searchRef.current?.focus({ preventScroll: true }); }}>
                {task} <ArrowUpRight size={15} aria-hidden="true"/>
              </button>)}</div>
          </> : !catalog ? <a href={searchURL(query)} className="nav-search-all" onClick={closeSearch}>Перейти к подбору <ArrowRight size={16}/></a> : <>
            <p className="nav-prompt" role="status">{search?.category?.name || 'Поиск по каталогу'} · Серий найдено — {matches.length}</p>
            {matches.slice(0, 3).map(item => <a key={item.id} href={productURL(item.id)} onClick={closeSearch} className="nav-result">
              {item.photos[0] && <img src={item.photos[0]} alt="" className="h-14 w-16 shrink-0 rounded-[14px] bg-white object-contain" />}
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.name}</span><span className="block truncate text-xs text-ps-muted">{item.series} · {item.code}</span></span><ArrowUpRight size={17} className="shrink-0 text-ps-ink/45" />
            </a>)}
            {!matches.length && <p className="px-3 pb-2 text-sm text-ps-muted">Уточните вид обработки или выберите раздел каталога.</p>}
            <a href={matches.length ? searchURL(query) : '#catalog'} onClick={closeSearch} className="nav-search-all">
              {matches.length ? 'Показать все серии' : 'Открыть каталог'} <ArrowRight size={16}/>
            </a>
          </>}
        </div>}
        <div className="relative">
          <div className="nav-dock-shell">
            <div className="nav-dock-core">
              {!searchOpen && <>
                <button onClick={() => setOpen(v => !v)} className="nav-menu-btn" aria-label="Меню" aria-expanded={open}>
                  <span className={`burger ${open ? 'burger-open' : ''}`} aria-hidden="true"><span /><span /></span>
                  <span className="hidden md:inline">Меню</span>
                </button>
                {!home && <>
                <span className="hidden h-6 w-px shrink-0 bg-white/12 md:block" aria-hidden="true" />
                <div className="hidden min-w-0 items-center gap-3.5 md:flex lg:gap-4">
                  {CODES.map((code) => {
                    const r = rates[code];
                    const up = r.value >= r.previous;
                    return (
                      <span key={code} className="flex flex-col leading-none" title={rateTitle(code)}>
                        <span className="text-[9px] font-medium uppercase tracking-[0.12em] text-white/45">{code}</span>
                        <span className="mt-1 flex items-center gap-1 font-mono-tech text-[11px] lg:text-[12px] text-white/95">
                          {rates.source === 'fallback' && <span className="text-white/35" aria-hidden="true">≈</span>}
                          {formatRate(r.value)}
                          <span className={`text-[8px] ${up ? 'text-emerald-400' : 'text-rose-400'}`} aria-hidden="true">{up ? '▲' : '▼'}</span>
                        </span>
                      </span>
                    );
                  })}
                </div>
                <span className="hidden h-6 w-px shrink-0 bg-white/12 md:block" aria-hidden="true" />
                </>}
              </>}
              <form role="search" className="nav-search-form" onSubmit={event => {
                event.preventDefault();
                if (!query.trim()) return;
                window.location.hash = searchURL(query);
                closeSearch();
              }}>
                <Search size={18} className="shrink-0 text-ps-ink/65" aria-hidden="true" />
                <input ref={searchRef} id="task-search" type="text" inputMode="search" enterKeyHint="search" maxLength={200}
                  value={query} onChange={event => setQuery(event.target.value)} onFocus={() => { setOpen(false); setSearchOpen(true); }}
                  aria-label="Опишите производственную задачу или укажите модель" placeholder={searchOpen ? 'Материал, операция, размер' : 'Опишите задачу или укажите модель'} />
                {query.trim() && <button type="submit" className="nav-submit" aria-label="Показать результаты"><ArrowRight size={18}/></button>}
                {searchOpen && <button type="button" onClick={closeSearch} aria-label="Закрыть поиск" className="nav-search-close"><X size={17}/></button>}
              </form>
              {!searchOpen && (home
                ? <a className="nav-cta nav-catalog" href="#catalog" onClick={() => setOpen(false)}><LayoutGrid size={16} aria-hidden="true"/>Каталог</a>
                : <button onClick={() => go('select')} className="nav-cta"><span className="sm:hidden">Подбор</span><span className="hidden sm:inline">Подобрать станок</span></button>)}
            </div>
          </div>
          {open && (
            <nav className="nav-menu animate-panel-in" aria-label="Основное меню">
              {LINKS.map((l, i) => (
                <button key={l.label} onClick={() => go(l.target)} style={{ animationDelay: `${i * 40}ms` }}
                  className="nav-menu-item animate-menu-item">
                  {l.label}<span className="font-mono-tech text-[11px] text-ps-accent">0{i + 1}</span>
                </button>
              ))}
              <div className="animate-menu-item mx-1 mb-1 mt-1 rounded-[18px] bg-white/[0.055] px-4 py-3.5" style={{ animationDelay: '120ms' }}>
                <div className="flex items-center justify-between gap-2 text-[9.5px] uppercase tracking-[0.14em] text-white/45">
                  <span className="flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${rates.source === 'cbr' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                    Курсы ЦБ РФ
                  </span>
                  <span className="font-mono-tech normal-case tracking-normal">{rates.source === 'cbr' ? dateLabel : 'офлайн-курс'}</span>
                </div>
                <div className="mt-2.5 space-y-2">
                  {CODES.map((code) => {
                    const r = rates[code];
                    const up = r.value >= r.previous;
                    return (
                      <div key={code} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                        <span className="text-white/60">{code === 'USD' ? 'Доллар США' : 'Китайский юань'}</span>
                        <span className="font-mono-tech">
                          {rates.source === 'fallback' && '≈ '}
                          {formatRate(r.value)} ₽
                          <span className={`ml-2 text-[10px] ${up ? 'text-emerald-400' : 'text-rose-400'}`}>{up ? '+' : '−'}{formatRate(Math.abs(r.value - r.previous))}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
                <a href="https://www.cbr.ru/currency_base/daily/" target="_blank" rel="noreferrer" className="mt-2.5 inline-flex items-center gap-1 text-[10px] text-white/40 transition-colors duration-[var(--dur-quick)] hover:text-white/80">
                  Источник: cbr.ru ↗
                </a>
              </div>
            </nav>
          )}
        </div>
      </div>
    </header>
  );
};
