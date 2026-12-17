import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle2 } from 'lucide-react';
import { MATERIALS, MODELS, POWERS, SPECS, formatRub } from '../data/laserData';

const GALLERY = [
  { src: './images/laser-table.jpg', alt: 'Сменный стол лазерного станка' },
  { src: './images/laser-head.jpg', alt: 'Режущая голова в процессе резки' },
  { src: './images/laser-parts.jpg', alt: 'Детали после лазерной резки' },
];

/* ───────────── Product card (как на сайте) ───────────── */
export const ProductCard: React.FC = () => {
  const [i, setI] = useState(0);
  const go = (d: number) => setI((v) => (v + d + GALLERY.length) % GALLERY.length);
  return (
    <section id="product" className="max-w-[1100px] mx-auto px-5 sm:px-8 pt-24 pb-10">
      <nav className="text-[14px] text-ps-ink/80 mb-8 flex items-center gap-4">
        <span>Каталог</span><span className="text-ps-muted">/</span><span>Лазерное оборудование для резки металла</span>
      </nav>
      <div className="grid grid-cols-1 lg:grid-cols-2 bg-ps-card border border-ps-line rounded-[28px] overflow-hidden">
        <div className="p-6 sm:p-10 lg:border-r border-ps-line">
          <div className="relative aspect-[16/9] rounded-lg overflow-hidden bg-ps-ink/5">
            <img src={GALLERY[i].src} alt={GALLERY[i].alt} className="w-full h-full object-cover" />
            {[-1, 1].map((d) => (
              <button key={d} onClick={() => go(d)} aria-label={d < 0 ? 'Назад' : 'Вперёд'}
                className={`absolute top-1/2 -translate-y-1/2 ${d < 0 ? 'left-2' : 'right-2'} w-10 h-10 rounded-full bg-white shadow flex items-center justify-center hover:bg-ps-accent hover:text-white transition-colors cursor-pointer`}>
                {d < 0 ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
              </button>
            ))}
            <span className="absolute bottom-2 right-2 bg-white rounded-full px-2.5 py-0.5 text-[12px] font-mono-tech">{i + 1} / {GALLERY.length}</span>
          </div>
          <div className="mt-4 flex gap-2.5">
            {GALLERY.map((g, k) => (
              <button key={g.src} onClick={() => setI(k)}
                className={`w-14 h-14 rounded-lg overflow-hidden border-2 cursor-pointer ${k === i ? 'border-ps-accent' : 'border-ps-line'}`}>
                <img src={g.src} alt="" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        </div>
        <div className="p-6 sm:p-10 flex flex-col justify-center">
          <div className="text-[11px] uppercase tracking-[0.18em] text-ps-muted font-medium">Лазерное оборудование для резки металла</div>
          <h2 className="mt-4 text-[34px] sm:text-[40px] font-bold leading-[1.05] tracking-[-0.03em]">
            Оптоволоконный станок, закрытый корпус
          </h2>
          <p className="mt-3 text-[17px] text-ps-ink/80">Со сменным столом-шаттлом</p>
          <div className="mt-6 divide-y divide-ps-line border-y border-ps-line text-[14px]">
            <div className="flex justify-between py-3"><span className="text-ps-muted">Цена</span><span className="font-semibold">Ориентир от {formatRub(MODELS[0].price)}</span></div>
            <div className="flex justify-between py-3"><span className="text-ps-muted">Наличие</span><span className="font-semibold">Уточняется перед расчётом</span></div>
          </div>
          <a href="#lead" className="mt-6 inline-flex items-center justify-center h-12 px-8 rounded-lg bg-ps-accent hover:bg-ps-accent-hover text-white font-semibold text-[15px] transition-colors self-start">
            Подобрать под мою задачу
          </a>
        </div>
      </div>
    </section>
  );
};

/* ───────────── Key params (dark) ───────────── */
export const KeyParams: React.FC = () => (
  <section className="max-w-[1100px] mx-auto px-5 sm:px-8 pb-10">
    <div className="bg-ps-dark text-white rounded-[28px] p-6 sm:p-10">
      <div className="text-[11px] uppercase tracking-[0.18em] text-white/55 font-medium">Ключевые параметры</div>
      <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-6">
        {[
          { l: 'Моделей в серии', v: String(MODELS.length) },
          { l: 'Цена, ориентир', v: formatRub(MODELS[0].price) },
          { l: 'Наличие', v: 'Под заказ' },
        ].map((x) => (
          <div key={x.l}>
            <div className="text-[14px] text-white/60">{x.l}</div>
            <div className="mt-1 text-[30px] font-bold tracking-[-0.02em]">{x.v}</div>
          </div>
        ))}
      </div>
      <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-x-10 border-t border-white/10">
        {SPECS.map((s) => (
          <div key={s.label} className="flex justify-between gap-4 py-3.5 border-b border-white/10 text-[14px]">
            <span className="text-white/55">{s.label}</span>
            <span className="font-medium text-right">{s.value}</span>
          </div>
        ))}
      </div>
    </div>
  </section>
);

/* ───────────── Models ───────────── */
export const Models: React.FC<{ onPick: (name: string) => void }> = ({ onPick }) => (
  <section id="models" className="max-w-[1100px] mx-auto px-5 sm:px-8 py-16">
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
      <div>
        <div className="text-[11px] uppercase tracking-[0.18em] text-ps-muted font-medium">Модели в серии</div>
        <h2 className="mt-3 text-[34px] sm:text-[42px] font-bold tracking-[-0.03em] leading-[1.05]">Комплектации PS Fiber</h2>
      </div>
      <p className="text-[15px] text-ps-muted max-w-[360px]">Мощность источника и размер поля подбираем под толщину металла и объём заказов.</p>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {MODELS.map((m) => (
        <article key={m.id} className="group bg-ps-card border border-ps-line rounded-[22px] p-6 flex flex-col hover:border-ps-ink/40 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-ps-muted">{m.field} мм</span>
            {m.tag && <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-ps-accent/10 text-ps-accent">{m.tag}</span>}
          </div>
          <h3 className="mt-4 text-[22px] font-bold tracking-[-0.02em]">{m.name}</h3>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-[44px] font-bold tracking-[-0.04em] leading-none">{m.power}</span>
            <span className="text-[15px] text-ps-muted">кВт</span>
          </div>
          <div className="mt-5 pt-4 border-t border-ps-line flex justify-between text-[13px]">
            <span className="text-ps-muted">Ускорение</span><span className="font-medium">{m.accel}</span>
          </div>
          <div className="mt-auto pt-5 flex items-center justify-between">
            <span className="font-semibold text-[16px]">от {formatRub(m.price)}</span>
            <button onClick={() => onPick(`${m.name} ${m.power} кВт`)}
              className="w-10 h-10 rounded-full border border-ps-line group-hover:bg-ps-accent group-hover:border-ps-accent group-hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Выбрать модель">
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </article>
      ))}
    </div>
  </section>
);

/* ───────────── Speed calculator ───────────── */
export const Calculator: React.FC = () => {
  const [mat, setMat] = useState(MATERIALS[0].id);
  const [power, setPower] = useState(6);
  const [t, setT] = useState(3);
  const m = MATERIALS.find((x) => x.id === mat)!;

  const r = useMemo(() => {
    const maxT = +(m.maxK * Math.pow(power, 0.75)).toFixed(1);
    const speed = (m.k * Math.pow(power, 0.85)) / Math.pow(t, 1.3);
    const o2 = mat === 'steel' && t >= 6;
    return {
      maxT,
      over: t > maxT,
      speed: Math.min(speed, 60),
      gas: o2 ? 'Кислород O₂' : t <= 2 && mat === 'steel' ? 'Воздух' : 'Азот N₂',
      pressure: o2 ? '0.6 – 1.0 бар' : '12 – 18 бар',
      parts: Math.round(Math.min(speed, 60) * 60 / 1.2),
    };
  }, [m, power, t, mat]);

  return (
    <section id="calc" className="max-w-[1100px] mx-auto px-5 sm:px-8 py-16">
      <div className="text-[11px] uppercase tracking-[0.18em] text-ps-muted font-medium">Калькулятор</div>
      <h2 className="mt-3 text-[34px] sm:text-[42px] font-bold tracking-[-0.03em] leading-[1.05] mb-8">Скорость резки под ваш металл</h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 bg-ps-card border border-ps-line rounded-[28px] overflow-hidden">
        <div className="p-6 sm:p-10 space-y-8 lg:border-r border-ps-line">
          <div>
            <div className="text-[13px] text-ps-muted mb-3">Материал</div>
            <div className="flex flex-wrap gap-2">
              {MATERIALS.map((x) => (
                <button key={x.id} onClick={() => setMat(x.id)}
                  className={`h-10 px-4 rounded-full text-[14px] font-medium border transition-colors cursor-pointer ${mat === x.id ? 'bg-ps-ink text-white border-ps-ink' : 'border-ps-line hover:border-ps-ink/50'}`}>
                  {x.name}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-[13px] text-ps-muted mb-3">Мощность источника</div>
            <div className="grid grid-cols-4 gap-2">
              {POWERS.map((p) => (
                <button key={p} onClick={() => setPower(p)}
                  className={`h-11 rounded-xl text-[14px] font-semibold border transition-colors cursor-pointer ${power === p ? 'bg-ps-accent text-white border-ps-accent' : 'border-ps-line hover:border-ps-ink/50'}`}>
                  {p} кВт
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="flex justify-between items-baseline mb-3">
              <span className="text-[13px] text-ps-muted">Толщина листа</span>
              <span className="text-[24px] font-bold">{t} <span className="text-[14px] text-ps-muted font-normal">мм</span></span>
            </div>
            <input type="range" min={0.5} max={40} step={0.5} value={t} onChange={(e) => setT(+e.target.value)} className="ps-slider" />
            <div className="mt-2 flex justify-between text-[12px] text-ps-muted"><span>0.5</span><span>20</span><span>40 мм</span></div>
          </div>
        </div>
        <div className="p-6 sm:p-10 bg-ps-dark text-white flex flex-col justify-between gap-8">
          {r.over ? (
            <div>
              <div className="text-[13px] text-white/50">Результат</div>
              <div className="mt-2 text-[28px] font-bold leading-tight">Толщина выше предела для {power} кВт</div>
              <p className="mt-3 text-white/60 text-[15px]">Максимум для этого материала — {r.maxT} мм. Выберите более мощный источник.</p>
            </div>
          ) : (
            <div>
              <div className="text-[13px] text-white/50">Скорость резки</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[64px] font-bold tracking-[-0.04em] leading-none">{r.speed.toFixed(r.speed < 10 ? 2 : 1)}</span>
                <span className="text-white/50 text-[16px]">м/мин</span>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-4 text-[14px]">
                <div className="bg-white/5 rounded-xl p-4"><div className="text-white/50 text-[12px]">Газ</div><div className="mt-1 font-semibold">{r.gas}</div></div>
                <div className="bg-white/5 rounded-xl p-4"><div className="text-white/50 text-[12px]">Давление</div><div className="mt-1 font-semibold">{r.pressure}</div></div>
                <div className="bg-white/5 rounded-xl p-4"><div className="text-white/50 text-[12px]">Макс. толщина</div><div className="mt-1 font-semibold">{r.maxT} мм</div></div>
                <div className="bg-white/5 rounded-xl p-4"><div className="text-white/50 text-[12px]">Деталей 300 мм / час</div><div className="mt-1 font-semibold">≈ {r.parts}</div></div>
              </div>
            </div>
          )}
          <p className="text-[12px] text-white/40">Расчёт ориентировочный. Точные режимы подбирает технолог по вашему чертежу.</p>
        </div>
      </div>
    </section>
  );
};

/* ───────────── Lead form ───────────── */
export const LeadForm: React.FC<{ preset: string }> = ({ preset }) => {
  const [sent, setSent] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', comment: '' });
  const model = preset || 'Не определился';

  return (
    <section id="lead" className="max-w-[1100px] mx-auto px-5 sm:px-8 py-16">
      <div className="bg-ps-dark text-white rounded-[28px] p-6 sm:p-12 grid grid-cols-1 lg:grid-cols-2 gap-10">
        <div>
          <div className="text-[11px] uppercase tracking-[0.18em] text-white/55 font-medium">Заявка</div>
          <h2 className="mt-3 text-[34px] sm:text-[44px] font-bold tracking-[-0.03em] leading-[1.05]">Подберём станок под вашу задачу</h2>
          <p className="mt-4 text-white/60 text-[15px] max-w-[400px]">Инженер перезвонит в течение 30 минут, рассчитает стоимость и сроки поставки.</p>
          <ul className="mt-8 space-y-3 text-[15px]">
            {['Тестовая резка вашей детали бесплатно', 'Лизинг от 0% первоначального взноса', 'Сервис и запчасти со склада в РФ'].map((x) => (
              <li key={x} className="flex items-center gap-3"><Check className="w-4 h-4 text-ps-accent" />{x}</li>
            ))}
          </ul>
        </div>
        {sent ? (
          <div className="bg-white/5 rounded-2xl p-8 flex flex-col justify-center">
            <CheckCircle2 className="w-10 h-10 text-ps-accent" />
            <h3 className="mt-4 text-[26px] font-bold">Спасибо, {form.name || 'заявка принята'}!</h3>
            <p className="mt-2 text-white/60">Мы свяжемся с вами по номеру {form.phone}. Модель: {model}.</p>
            <button onClick={() => setSent(false)} className="mt-6 self-start h-11 px-5 rounded-xl border border-white/20 hover:border-white text-[14px] cursor-pointer">Отправить ещё</button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); setSent(true); }} className="space-y-3">
            <div className="h-12 px-4 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between text-[14px]">
              <span className="text-white/50">Модель</span><span className="font-medium">{model}</span>
            </div>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ваше имя"
              className="w-full h-12 px-4 rounded-xl bg-white/5 border border-white/10 focus:border-ps-accent outline-none text-[15px] placeholder:text-white/35" />
            <input required type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+7 (___) ___-__-__"
              className="w-full h-12 px-4 rounded-xl bg-white/5 border border-white/10 focus:border-ps-accent outline-none text-[15px] placeholder:text-white/35" />
            <textarea value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} placeholder="Материал, толщина, объём в месяц"
              rows={3} className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 focus:border-ps-accent outline-none text-[15px] placeholder:text-white/35 resize-none" />
            <button type="submit" className="w-full h-13 py-3.5 rounded-xl bg-ps-accent hover:bg-ps-accent-hover font-semibold text-[15px] transition-colors cursor-pointer">
              Подобрать под мою задачу
            </button>
            <p className="text-[12px] text-white/40">Нажимая кнопку, вы соглашаетесь с обработкой персональных данных.</p>
          </form>
        )}
      </div>
    </section>
  );
};
