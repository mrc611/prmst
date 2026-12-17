import { groupSeries } from '../data/catalog';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { type CatalogData, productURL } from '../data/catalog';
import { searchMachines } from '../data/searchMachines';
import { formatRate, formatRateDate, useCbrRates, type CurrencyCode } from '../hooks/useCbrRates';

export type NavTarget = 'home' | 'catalog' | 'product' | 'select' | 'contact';

export interface Props {
  onNavigate: (target: NavTarget) => void;
  catalog?: CatalogData | null;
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

export const Navbar: React.FC<Props> = ({ onNavigate, catalog }) => {
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => catalog ? groupSeries(searchMachines(catalog, query)).map(group => group[0]) : [], [catalog, query]);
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

  const openSearch = () => {
    setOpen(false);
    setSearchOpen(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        if (searchOpen) closeSearch();
        return;
      }
      if (event.key === '/' && !searchOpen) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        event.preventDefault();
        openSearch();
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
      <div ref={dockRef} className="pointer-events-auto fixed bottom-[max(14px,env(safe-area-inset-bottom))] left-1/2 z-[80] w-[calc(100%-24px)] max-w-[780px] -translate-x-1/2 sm:w-[calc(100%-48px)]">
        {searchOpen && query.trim() && <div role="region" aria-label="Результаты поиска станков" className="nav-results animate-panel-in">
          <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-ps-muted"><span>{matches.length ? `Найдено: ${matches.length}` : 'Подходящих станков пока нет'}</span><span className="hidden sm:inline">Поиск по моделям и характеристикам</span></div>
          {matches.slice(0, 7).map(item => <a key={item.id} href={productURL(item.id)} onClick={() => { setSearchOpen(false); setQuery(''); }} className="nav-result">
            {item.photos[0] && <img src={item.photos[0]} alt="" className="h-14 w-16 shrink-0 rounded-[14px] bg-white object-contain" />}
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.name}</span><span className="block truncate text-xs text-ps-muted">{item.series} · {item.code}</span></span><ArrowUpRight size={17} className="shrink-0 text-ps-ink/45" />
          </a>)}
          {matches.length > 7 && <a href="#catalog" onClick={() => setSearchOpen(false)} className="block rounded-[16px] px-3 py-3 text-center text-sm font-medium text-ps-ink transition-colors duration-[var(--dur-quick)] hover:bg-white">Открыть каталог</a>}
          {!matches.length && <p className="px-3 pb-3 text-sm text-ps-muted">Попробуйте указать тип обработки, материал, размер или модель.</p>}
        </div>}
        <div className="relative">
          <div className="nav-dock-shell">
            <div className="nav-dock-core">
              {searchOpen ? (
                <form role="search" className="nav-search-form" onSubmit={event => { event.preventDefault(); if (matches[0]) { window.location.hash = productURL(matches[0].id); closeSearch(); } }}>
                  <Search size={17} className="shrink-0 text-ps-ink/55" aria-hidden="true" />
                  <input ref={searchRef} type="text" inputMode="search" enterKeyHint="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Поиск станков по задаче и характеристикам" placeholder="Например: резать трубы 6 метров" autoFocus />
                  <button type="button" onClick={closeSearch} aria-label="Закрыть поиск" className="nav-search-close"><X size={17} /></button>
                </form>
              ) : <>
                <button onClick={() => setOpen(v => !v)} className="nav-menu-btn" aria-label="Меню" aria-expanded={open}>
                  <span className={`burger ${open ? 'burger-open' : ''}`} aria-hidden="true"><span /><span /></span>
                  <span className="hidden md:inline">Меню</span>
                </button>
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
                <button onClick={openSearch} aria-label="Открыть поиск станков" className="nav-search-trigger">
                  <Search size={17} className="shrink-0 text-ps-ink/65" aria-hidden="true" />
                  <span className="truncate text-ps-ink/60">Поиск станка</span>
                  <span className="search-hint" aria-hidden="true">/</span>
                </button>
                <button onClick={() => go('select')} className="nav-cta">
                  <span className="sm:hidden">Подбор</span><span className="hidden sm:inline">Подобрать станок</span>
                </button>
              </>}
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
