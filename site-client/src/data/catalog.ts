export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  series: string;
  seriesId: string;
  category: string;
  subcategory: string;
  photos: string[];
  sharedPhoto: boolean;
  specs: Record<string, string>;
  sourceName: string;
}
export interface CatalogData {
  categories: { id: string; name: string; count: number }[];
  items: CatalogItem[];
}
export const normalize = (value: string) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
export const productURL = (id: string) => `#product/${encodeURIComponent(id)}`;
export function highlights(item: CatalogItem) {
  const entries = Object.entries(item.specs);
  const important = entries.filter(([key]) => /рабочая зона|ход по ос|размер стола|мощност|диаметр обработ|длина обработ|усилие|длина гиба|система чпу/i.test(key));
  return (important.length ? important : entries).slice(0, 3);
}

export function groupSeries(items: CatalogItem[]) {
  const groups = new Map<string, CatalogItem[]>();
  for (const item of items) {
    const key = item.category + '/' + (item.seriesId || item.id);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups.values());
}
