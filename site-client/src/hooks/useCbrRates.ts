import { useEffect, useState } from 'react';

export type CurrencyCode = 'USD' | 'CNY';

export interface RateInfo {
  value: number;
  previous: number;
}

export interface CbrRates {
  USD: RateInfo;
  CNY: RateInfo;
  date: string;
  source: 'cbr' | 'fallback';
}

const API = 'https://www.cbr-xml-daily.ru/daily_json.js';
const CACHE_KEY = 'ps-cbr-rates-v1';
const CACHE_TTL = 6 * 60 * 60 * 1000;

/** Used only when the CBR feed cannot be reached; marked with "≈" in the UI. */
const FALLBACK: CbrRates = {
  USD: { value: 82.4, previous: 81.97 },
  CNY: { value: 11.45, previous: 11.39 },
  date: '',
  source: 'fallback',
};

interface DailyJson {
  Date?: string;
  Valute?: Record<string, { Value?: number; Previous?: number }>;
}

function readCache(): CbrRates | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; data: CbrRates };
    if (!parsed?.data?.USD?.value || !parsed?.data?.CNY?.value) return null;
    if (Date.now() - parsed.ts > CACHE_TTL) return null;
    return { ...parsed.data, source: 'cbr' };
  } catch {
    return null;
  }
}

export function formatRate(v: number): string {
  return v.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatRateDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function useCbrRates(): CbrRates {
  const [rates, setRates] = useState<CbrRates>(() => readCache() ?? FALLBACK);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);

    fetch(API, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('bad response'))))
      .then((data: DailyJson) => {
        if (!alive) return;
        const usd = data?.Valute?.USD;
        const cny = data?.Valute?.CNY;
        if (!usd?.Value || !cny?.Value) throw new Error('no rates');
        const next: CbrRates = {
          USD: { value: usd.Value, previous: usd.Previous ?? usd.Value },
          CNY: { value: cny.Value, previous: cny.Previous ?? cny.Value },
          date: data.Date ?? '',
          source: 'cbr',
        };
        setRates(next);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: next }));
        } catch {
          /* storage unavailable — live data still shown */
        }
      })
      .catch(() => {
        if (alive) setRates((prev) => (prev.source === 'cbr' ? prev : FALLBACK));
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      alive = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  return rates;
}
