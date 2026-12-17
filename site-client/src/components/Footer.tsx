import React from 'react';
import { Logo } from './Navbar';

export const Footer: React.FC = () => (
  <footer className="max-w-[1100px] mx-auto px-5 sm:px-8 pt-10 pb-12">
    <div className="border-t border-ps-line pt-10 grid grid-cols-1 sm:grid-cols-3 gap-8 text-[14px]">
      <div className="text-ps-ink">
        <Logo />
        <p className="mt-4 text-ps-muted max-w-[260px]">Металлообрабатывающее оборудование с поставкой, монтажом и сервисом по России.</p>
      </div>
      <div>
        <div className="text-ps-muted mb-2">Контакты</div>
        <a href="tel:+78000000000" className="block font-semibold text-[18px]">8 800 000-00-00</a>
        <a href="mailto:info@prime-stanki.ru" className="block mt-1 hover:text-ps-accent">info@prime-stanki.ru</a>
      </div>
      <div>
        <div className="text-ps-muted mb-2">Шоурум</div>
        <p>Москва, ул. Промышленная, 12<br />Пн–Пт 9:00–19:00</p>
      </div>
    </div>
    <div className="mt-10 text-[12px] text-ps-muted flex flex-col sm:flex-row justify-between gap-2">
      <span>© 2026 Прайм Станки</span>
      <span>Информация на сайте не является публичной офертой</span>
    </div>
  </footer>
);
