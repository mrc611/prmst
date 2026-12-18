import { type CatalogData, type CatalogItem, normalize } from './catalog';

export const searchURL = (query: string) => '#catalog?q=' + encodeURIComponent(query.trim());
export const examples = ['Резать трубы 6 метров', 'Гнуть листовую сталь', 'Точить валы'];

type Task = {
  category: string;
  series?: RegExp;
  length?: number;
};

function readTask(text: string): Task | undefined {
  const tube = /труб|профил/.test(text);
  // An operation takes precedence over the workpiece, e.g. bending a tube.
  if (/запчаст|расходник|комплектующ|сопл|линз|кабел|оптик/.test(text)) return { category: 'parts' };
  if (/свар|варить/.test(text)) return { category: 'weld', series: /свар/ };
  if (/чист[ик]|ржавчин|удалить краск/.test(text)) return { category: 'weld', series: /очист/ };
  if (/пробив|пробить|перфор/.test(text)) return { category: 'punch' };
  if (/гиб|гну[тщ]|вальц/.test(text)) {
    const series = tube ? /трубогиб/ : /вальц/.test(text) ? /вальц/ : /панел/.test(text) ? /панелегиб/ : /лист/.test(text) ? /листогиб|панелегиб/ : undefined;
    return { category: 'bend', series };
  }
  if (/токар|точить|точени|втулк|(?:^| )вал(?:ы|ов|а|у|ом)?(?: |$)/.test(text)) return { category: 'turn' };
  if (/фрез|сверл|обрабатывающ|пятиосев/.test(text)) return { category: 'mill' };
  if (tube) {
    // Only lengths in metres, or explicit millimetre lengths, can be compared
    // with the feed capacity. A bare mm value can be the diameter or wall.
    const metres = text.match(/(\d+(?:[.,]\d+)?)\s*(?:метр[а-я]*|м)(?=\s|$|[.,])/);
    const mm = text.match(/длин[а-я]*\s*(\d+)\s*мм/);
    const length = metres ? Number(metres[1].replace(',', '.')) * 1000 : mm ? Number(mm[1]) : undefined;
    return { category: 'tube', series: /труборез/, length };
  }
  if (/лист|раскро|резать|резк|рулон/.test(text)) return { category: 'sheet', series: /рулон/.test(text) ? /рулон/ : undefined };
}

const stop = new Set(['мне','нужен','нужна','нужно','ищу','для','под','хочу','станок','оборудование','чтобы','можно','по','на','и','из','с','в','до','от']);
const words = (value: string) => normalize(value).replace(/квт/g, 'kw').match(/[a-zа-я0-9]+/g) || [];

export function searchMachines(data: CatalogData, query: string) {
  const text = normalize(query);
  const terms = words(text).filter(term => !stop.has(term));
  const task = readTask(text);
  const category = data.categories.find(c => c.id === task?.category);
  const ranked: { item: CatalogItem; score: number }[] = [];
  if (!terms.length) return { items: [], category: undefined, length: undefined };

  for (const item of data.items) {
    const name = normalize(item.name);
    const code = normalize(item.code);
    const model = name.startsWith(text) || code.startsWith(text);
    if (task && !model) {
      if (item.category !== task.category || (task.series && !task.series.test(normalize(item.series)))) continue;
      if (task.length) {
        const feed = Object.entries(item.specs).find(([key]) => key.startsWith('Длина обработки труб'));
        if (!feed || !(Number(feed[1]) >= task.length)) continue;
      }
    }
    const title = words([name, code, item.sourceName, item.series, data.categories.find(c => c.id === item.category)?.name].join(' ')).join(' ');
    const specs = words(Object.entries(item.specs).flat().join(' ')).join(' ');
    const scores = terms.map(term => title.includes(term) ? 5 : specs.includes(term) ? 1 : 0);
    if (!task && !model && scores.includes(0)) continue;
    const score = (model ? 100 : 0) + scores.reduce<number>((sum, n) => sum + n, 0);
    ranked.push({ item, score });
  }

  return {
    items: ranked.sort((a, b) => b.score - a.score).map(row => row.item),
    category, length: task?.length,
  };
}
