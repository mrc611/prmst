export interface MachineModel {
  id: string;
  name: string;
  power: number;
  field: string;
  price: number;
  accel: string;
  tag?: string;
}

export const MODELS: MachineModel[] = [
  { id: 'm1', name: 'PS-3015 Fiber', power: 3, field: '3000 × 1500', price: 3758716, accel: '1.5 G', tag: 'Базовая' },
  { id: 'm2', name: 'PS-3015 Fiber', power: 6, field: '3000 × 1500', price: 4920000, accel: '1.5 G' },
  { id: 'm3', name: 'PS-4020 Fiber', power: 6, field: '4000 × 2000', price: 5640000, accel: '1.8 G', tag: 'Хит' },
  { id: 'm4', name: 'PS-4020 Fiber', power: 12, field: '4000 × 2000', price: 7980000, accel: '1.8 G' },
  { id: 'm5', name: 'PS-6025 Fiber', power: 12, field: '6000 × 2500', price: 9450000, accel: '2.0 G' },
  { id: 'm6', name: 'PS-6025 Fiber', power: 20, field: '6000 × 2500', price: 12800000, accel: '2.0 G', tag: 'Флагман' },
];

export interface MaterialProfile {
  id: string;
  name: string;
  k: number; // speed coefficient
  maxK: number; // max thickness coefficient
}

export const MATERIALS: MaterialProfile[] = [
  { id: 'steel', name: 'Углеродистая сталь', k: 10, maxK: 8 },
  { id: 'stainless', name: 'Нержавеющая сталь', k: 9, maxK: 5.5 },
  { id: 'aluminum', name: 'Алюминий', k: 7, maxK: 4.5 },
  { id: 'brass', name: 'Латунь', k: 5, maxK: 3 },
  { id: 'copper', name: 'Медь', k: 4, maxK: 2.5 },
];

export const POWERS = [3, 6, 12, 20];

export const SPECS: Array<{ label: string; value: string }> = [
  { label: 'Рабочее поле', value: '3000 × 1500 мм' },
  { label: 'Мощность источника', value: '3 – 20 кВт' },
  { label: 'Точность позиционирования', value: '±0.03 мм' },
  { label: 'Повторяемость', value: '±0.02 мм' },
  { label: 'Макс. скорость перемещения', value: '140 м/мин' },
  { label: 'Ускорение', value: 'до 2.0 G' },
  { label: 'Смена стола', value: '15 сек' },
  { label: 'Режущая голова', value: 'Raytools / автофокус' },
  { label: 'ЧПУ', value: 'Cypcut FSCUT 4000' },
  { label: 'Масса станка', value: '9 800 кг' },
];

export function formatRub(v: number): string {
  return v.toLocaleString('ru-RU').replace(/,/g, ' ') + ' ₽';
}
