// Серии оборудования для шорт-листа подбора.
// Названия — рабочие, по типу: заводские коды серий в маркетинговый слой не выносятся (ТЗ 12.2).
// priceFrom — цена «от» из выгрузки каталога (catalog-source/products.json), ₽; null — цена по запросу.
// models — число моделей в серии по выгрузке.
// limits — ограничения по материалам и толщинам из PIM. Пока PIM не заполнен, поля нет:
// интерфейс не делает технических утверждений и просит подтверждение у инженера (ТЗ 5.2, 15).
window.primeSeries = {
  sheet: [
    { id: "sheet-single", name: "Лазер листовой, один стол", table: "single", models: 9, priceFrom: 2031000 },
    { id: "sheet-cabin-single", name: "Лазер листовой, кабина и один стол", table: "cabin", models: 5, priceFrom: 2031000 },
    { id: "sheet-cabin", name: "Лазер листовой, защитная кабина", table: "cabin", models: 8, priceFrom: 3640000 },
    { id: "sheet-swap-open", name: "Лазер листовой, смена палет и открытый стол", table: "swap", models: 5, priceFrom: 3950000 },
    { id: "sheet-swap-cabin", name: "Лазер листовой, смена палет и кабина", table: "swap", models: 6, priceFrom: 5280000 },
    { id: "sheet-swap-cabin-wide-range", name: "Лазер листовой, смена палет и кабина, широкий диапазон моделей", table: "swap", models: 7, priceFrom: null },
    { id: "sheet-swap-cabin-hd", name: "Лазер листовой, сменный стол и кабина", table: "swap", models: 2, priceFrom: 4000000 },
    { id: "sheet-wide", name: "Лазер листовой широкоформатный", table: "wide", wide: true, models: 4, priceFrom: null },
    { id: "sheet-wide-2", name: "Лазер листовой широкоформатный, вторая линейка", table: "wide", wide: true, models: 4, priceFrom: null }
  ],
  tube: [
    { id: "tube-horizontal", name: "Труборез, горизонтальная станина", models: 6, priceFrom: 3758716 },
    { id: "tube-vertical", name: "Труборез, вертикальная станина", models: 4, priceFrom: 5800000 },
    { id: "tube-three-chuck-horizontal", name: "Трёхпатронный труборез, горизонтальная станина", models: 6, priceFrom: null },
    { id: "tube-three-chuck-vertical", name: "Трёхпатронный труборез, вертикальная станина", models: 10, priceFrom: null },
    { id: "tube-fast-round", name: "Высокоскоростной труборез для круглых труб", models: 2, priceFrom: null },
    { id: "tube-furniture", name: "Высокоскоростной труборез для мебельного производства", models: 1, priceFrom: null }
  ],
  bend: [
    { id: "bend-cnc-base", name: "Листогиб с ЧПУ, базовая линейка", models: 29, priceFrom: 1083028 },
    { id: "bend-cnc-extended", name: "Листогиб с ЧПУ, расширенная линейка", models: 25, priceFrom: 1900000 },
    { id: "bend-controller", name: "Листогиб с контроллером", models: 2, priceFrom: null }
  ],
  punch: [
    { id: "punch-combined", name: "Пробивка отверстий с лазерной резкой", models: 2, priceFrom: null },
    { id: "punch-combined-2", name: "Пробивка отверстий с лазерной резкой, вторая линейка", models: 1, priceFrom: null }
  ],
  weld: [
    { id: "weld-hand", name: "Установка ручной лазерной сварки", role: "weld", models: 7, priceFrom: 405080 },
    { id: "weld-clean", name: "Аппарат лазерной очистки", role: "clean", models: 4, priceFrom: 720905 },
    { id: "weld-clean-pulse", name: "Установка импульсной лазерной очистки", role: "clean", models: 5, priceFrom: null }
  ],
  turn: [],
  mill: [],
  parts: []
};
