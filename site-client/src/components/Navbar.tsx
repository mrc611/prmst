import { groupSeries } from '../data/catalog';
import React, { useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Menu, Search, X } from 'lucide-react';
import { type CatalogData, productURL } from '../data/catalog';
import { searchMachines } from '../data/searchMachines';
import { formatRate, formatRateDate, useCbrRates, type CurrencyCode } from '../hooks/useCbrRates';

export type NavTarget = 'home' | 'catalog' | 'product' | 'select' | 'contact';

export interface Props {
  progress: number;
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

export const Navbar: React.FC<Props> = ({ progress, onNavigate, catalog }) => {
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => catalog ? groupSeries(searchMachines(catalog,query)).map(group => group[0]) : [],[catalog,query]);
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

  return (
    <header className="fixed inset-x-0 top-0 z-[80] pointer-events-none">
      <div className="h-[3px] bg-ps-ink/90"><div className="h-full bg-ps-accent" style={{ width: `${progress * 100}%` }} /></div>
      <div className="max-w-[1600px] mx-auto px-4 sm:px-8 pt-4 flex items-start justify-between gap-3">
        <button onClick={() => go('home')} className="pointer-events-auto text-ps-ink pt-1 cursor-pointer bg-transparent border-0 p-0">
          <Logo />
        </button>
      </div>
      <div className="pointer-events-auto fixed bottom-[max(16px,env(safe-area-inset-bottom))] left-1/2 z-[80] w-[calc(100%-32px)] max-w-[760px] -translate-x-1/2">
        {searchOpen && query.trim() && <div role="region" aria-label="Результаты поиска станков" className="mb-2 max-h-[min(60vh,520px)] overflow-y-auto rounded-2xl border border-ps-line bg-ps-card p-2 text-ps-ink shadow-2xl">
          <div className="flex items-center justify-between px-3 py-2 text-xs text-ps-muted"><span>{matches.length ? `Найдено: ${matches.length}` : 'Подходящих станков пока нет'}</span><span>Поиск по моделям и характеристикам</span></div>
          {matches.slice(0,7).map(item=><a key={item.id} href={productURL(item.id)} onClick={()=>{setSearchOpen(false);setQuery('');}} className="flex min-h-[72px] items-center gap-3 rounded-xl px-2 py-2 hover:bg-white focus-visible:bg-white">
            {item.photos[0]&&<img src={item.photos[0]} alt="" className="h-14 w-16 shrink-0 rounded-lg bg-white object-contain"/>}
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.name}</span><span className="block truncate text-xs text-ps-muted">{item.series} · {item.code}</span></span><ArrowUpRight size={17} className="shrink-0 text-ps-accent"/>
          </a>)}
          {matches.length>7&&<a href="#catalog" onClick={()=>setSearchOpen(false)} className="block rounded-xl px-3 py-3 text-center text-sm font-medium text-ps-accent hover:bg-white">Открыть каталог</a>}
          {!matches.length&&<p className="px-3 pb-3 text-sm text-ps-muted">Попробуйте указать тип обработки, материал, размер или модель.</p>}
        </div>}
        <div className="relative flex min-h-14 items-center justify-between gap-2 rounded-2xl bg-ps-dark/95 px-2.5 py-2 text-white shadow-[0_14px_42px_rgba(0,0,0,.24)] backdrop-blur-md sm:px-4">
          {searchOpen ? <form role="search" className="flex w-full items-center gap-2" onSubmit={event=>{event.preventDefault();if(matches[0]){window.location.hash=productURL(matches[0].id);setSearchOpen(false);setQuery('');}}}>
            <Search size={19} className="shrink-0 text-ps-accent"/><input ref={searchRef} value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){setSearchOpen(false);setQuery('');}}} aria-label="Поиск станков по задаче и характеристикам" placeholder="Например: резать трубы 6 метров" className="min-w-0 flex-1 bg-transparent px-1 text-sm text-white outline-none placeholder:text-white/50" autoFocus/>
            <button type="button" onClick={()=>{setSearchOpen(false);setQuery('');}} aria-label="Закрыть поиск" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg hover:bg-white/10"><X size={18}/></button>
          </form> : <>
          <div className="relative flex shrink-0 items-center">
            <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 text-[14px] font-medium cursor-pointer" aria-label="Меню" aria-expanded={open}>
              {open ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              <span className="hidden xs:inline sm:inline">Меню</span>
            </button>
          </div>
          <span className="h-7 w-px shrink-0 bg-white/15" />
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-4">
              {CODES.map((code) => {
                const r = rates[code];
                const up = r.value >= r.previous;
                return (
                  <span key={code} className="flex flex-col leading-none" title={rateTitle(code)}>
                    <span className="text-[9px] font-medium uppercase tracking-[0.12em] text-white/45">
                      {code}
                    </span>
                    <span className="mt-1 flex items-center gap-1 font-mono-tech text-[11px] sm:text-[12.5px] text-white/95">
                      {rates.source === 'fallback' && <span className="text-white/35" aria-hidden="true">≈</span>}
                      {formatRate(r.value)}
                      <span className={`text-[8px] ${up ? 'text-emerald-400' : 'text-rose-400'}`} aria-hidden="true">
                        {up ? '▲' : '▼'}
                      </span>
                    </span>
                  </span>
                );
              })}
          </div>
          <span className="hidden h-7 w-px shrink-0 bg-white/15 sm:block" />
          <button onClick={()=>{setOpen(false);setSearchOpen(true);requestAnimationFrame(()=>searchRef.current?.focus());}} aria-label="Открыть поиск станков" className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-xs text-white/60 hover:bg-white/10 sm:px-3"><Search size={16} className="shrink-0 text-ps-accent"/><span className="truncate">Поиск станка</span></button>
          <button onClick={() => go('select')} className="ml-auto inline-flex min-h-10 shrink-0 items-center rounded-xl bg-ps-accent px-3 text-[12px] font-semibold text-white transition-colors hover:bg-ps-accent-hover sm:px-4 sm:text-[13px]">
            <span className="sm:hidden">Подбор</span><span className="hidden sm:inline">Подобрать станок</span>
          </button>
          {open && (
            <nav className="absolute bottom-[calc(100%+10px)] left-0 w-[min(290px,calc(100vw-32px))] rounded-2xl bg-ps-dark p-2 text-white shadow-2xl">
              {LINKS.map((l, i) => (
                <button key={l.label} onClick={() => go(l.target)}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-xl hover:bg-white/10 text-[15px] cursor-pointer">
                  {l.label}<span className="font-mono-tech text-[11px] text-ps-accent">0{i + 1}</span>
                </button>
              ))}

              <div className="mt-1 mx-1 mb-1 rounded-xl bg-white/[0.06] px-3.5 py-3">
                <div className="flex items-center justify-between gap-2 text-[9.5px] uppercase tracking-[0.14em] text-white/45">
                  <span className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full ${rates.source === 'cbr' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                    Курсы ЦБ РФ
                  </span>
                  <span className="font-mono-tech normal-case tracking-normal">
                    {rates.source === 'cbr' ? dateLabel : 'офлайн-курс'}
                  </span>
                </div>
                <div className="mt-2 space-y-1.5">
                  {CODES.map((code) => {
                    const r = rates[code];
                    const up = r.value >= r.previous;
                    return (
                      <div key={code} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                        <span className="text-white/60">{code === 'USD' ? 'Доллар США' : 'Китайский юань'}</span>
                        <span className="font-mono-tech">
                          {rates.source === 'fallback' && '≈ '}
                          {formatRate(r.value)} ₽
                          <span className={`ml-2 text-[10px] ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {up ? '+' : '−'}{formatRate(Math.abs(r.value - r.previous))}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
                <a
                  href="https://www.cbr.ru/currency_base/daily/"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-[10px] text-white/40 hover:text-white/80 transition-colors"
                >
                  Источник: cbr.ru ↗
                </a>
              </div>
            </nav>
          )}
          </>}
        </div>
      </div>
    </header>
  );
};
