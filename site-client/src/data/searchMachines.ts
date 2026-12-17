import { type CatalogData, type CatalogItem, normalize } from './catalog';

const intents: Record<string, string[]> = {
  sheet: ['лист', 'раскрой', 'резка металла', 'лазерная резка'],
  tube: ['труб', 'профил', 'труборез'],
  bend: ['гиб', 'листогиб', 'пресс гиб'],
  turn: ['токар', 'вал', 'втулк', 'точени'],
  mill: ['фрез', 'обрабатывающ', 'сверлени'],
  punch: ['пробив', 'перфорац'],
  weld: ['свар', 'очистк'],
  parts: ['запчаст', 'расходник', 'сопл', 'линз'],
};
const stop = new Set(['мне','нужен','нужна','нужно','ищу','для','под','хочу','станок','оборудование','чтобы','можно','по','на','и','из','с','в','до','от','мм','квт']);
const words = (value: string) => normalize(value).match(/[a-zа-я0-9]+/g) || [];

export function searchMachines(data: CatalogData, query: string): CatalogItem[] {
  const terms = words(query).filter(term => term.length > 1 && !stop.has(term));
  if (!terms.length) return [];
  const specificCategory = terms.find(term=>/труб|профил|гиб|токар|фрез|пробив|свар|очист|сопл|линз/.test(term));
  const preferred = specificCategory && Object.keys(intents).find(key=>intents[key].some(hint=>hint.includes(specificCategory.slice(0,5)) || specificCategory.includes(hint.slice(0,5))));
  const scored = data.items.map(item => {
    const category = data.categories.find(c => c.id === item.category)?.name || '';
    const title = normalize([item.name,item.code,item.sourceName,item.series,category].join(' '));
    const specs = normalize(Object.entries(item.specs).flat().join(' '));
    const intent = (intents[item.category] || []).join(' ');
    let score = 0;
    for (const term of terms) {
      const root = term.length > 5 ? term.slice(0,-2) : term;
      if (title.includes(term)) score += 5;
      else if (title.includes(root)) score += 3;
      else if (intent.includes(root)) score += 3;
      else if (specs.includes(term) || specs.includes(root)) score += 1;
      else return { item, score: 0 };
    }
    if (preferred) score += item.category === preferred ? 25 : -10;
    if (normalize(item.name).startsWith(normalize(query))) score += 8;
    return {item,score};
  });
  return scored.filter(row=>row.score>0).sort((a,b)=>b.score-a.score || a.item.name.localeCompare(b.item.name,'ru',{numeric:true})).map(row=>row.item);
}
