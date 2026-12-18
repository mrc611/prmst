import { useMemo, useState } from 'react';
import { searchMachines, searchURL } from '../data/searchMachines';
import { ArrowRight, ArrowUpRight, Search, X, ChevronLeft, ChevronRight, Package } from 'lucide-react';
import { type CatalogData, type CatalogItem, groupSeries, highlights, normalize, productURL } from '../data/catalog';

export function ProductImage({ item, index = 0, eager = false }: { item: CatalogItem; index?: number; eager?: boolean }) {
  return item.photos[index] ? <img src={item.photos[index]} alt={`${item.series} · ${item.name}`} loading={eager ? 'eager' : 'lazy'} decoding="async" className="product-image" /> : <div className="photo-placeholder"><Package size={48}/><span>Фотография уточняется</span></div>;
}

export function ProductCard({ item, variants = [item] }: { item: CatalogItem; variants?: CatalogItem[] }) {
  return <article className="product-card">
    <a href={productURL(item.id)} className="product-card-photo"><ProductImage item={item}/><span className="product-code">Моделей · {variants.length}</span><span className="product-arrow"><ArrowUpRight size={19}/></span></a>
    <div className="product-card-body"><h2><a href={productURL(item.id)}>{item.series || item.name}</a></h2>
      <p className="product-series">{variants.slice(0, 3).map(model => model.name).join(' · ')}{variants.length > 3 && ' …'}</p>
      <div className="product-card-bottom"><span>Цена по запросу</span><a href={productURL(item.id)} aria-label={`Подробнее о ${item.name}`}><ArrowRight size={20}/></a></div>
    </div>
  </article>;
}

export function StoreCatalog({ data, category, initialQuery }: { data: CatalogData; category: string; initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const changeQuery = (text: string) => {
    setQuery(text);
    setPage(1);
    if (initialQuery) history.replaceState(null, '', text.trim() ? searchURL(text) : '#catalog');
  };
  const [series, setSeries] = useState('all');
  const [sort, setSort] = useState('default');
  const [page, setPage] = useState(1);
  const categoryItems = useMemo(() => data.items.filter(item => category === 'all' || item.category === category), [data, category]);
  const seriesOptions = useMemo(() => Array.from(new Map(categoryItems.map(i => [i.seriesId, i.series])).entries()), [categoryItems]);
  const search = useMemo(() => query.trim()
    ? searchMachines({ categories: data.categories, items: categoryItems }, query)
    : null, [data, categoryItems, query]);
  const list = useMemo(() => {
    const result = search?.items ?? categoryItems;
    const groups = groupSeries(series === 'all' ? result : result.filter(i => i.seriesId === series));
    return sort === 'name' ? groups.sort(([a],[b]) => a.series.localeCompare(b.series, 'ru', { numeric: true })) : groups;
  }, [categoryItems, search, series, sort]);
  const pages = Math.max(1, Math.ceil(list.length / 24));
  const currentPage = Math.min(page, pages);
  const selectedCategory = data.categories.find(c => c.id === category);
  const reset = () => { changeQuery(''); setSeries('all'); };
  const turn = (next: number) => { setPage(next); document.getElementById('catalog-results')?.scrollIntoView({ block: 'start' }); };
  return <div className="store-shell">
    <div className="breadcrumbs"><a href="#home">Главная</a><span>/</span><span>Каталог</span>{selectedCategory && <><span>/</span><span>{selectedCategory.name}</span></>}</div>
    {initialQuery && search ? (
      <header className="catalog-heading task-heading">
        <div>
          <p className="eyebrow">Подбор по задаче</p>
          <h1>{search.category?.name || 'Результаты поиска'}</h1>
          {search.category && <p>
            {search.length ? `Длина обработки трубы от ${search.length.toLocaleString('ru')} мм. ` : ''}
            Показаны серии по типу обработки. Проверьте материал и размеры заготовки в характеристиках модели.
          </p>}
        </div>
        <a href="#catalog" className="store-button">Весь каталог <ArrowRight size={18}/></a>
      </header>
    ) : <>
    <header className="catalog-heading"><div><p className="eyebrow">Точность начинается с выбора</p><h1>{selectedCategory?.name || 'Оборудование для\nваших задач'}</h1><p>От отдельного станка до производственной линии. Характеристики, комплектации и подбор в одном каталоге.</p></div><a href="#select" className="store-button primary">Помочь с выбором <ArrowRight size={18}/></a></header>
    <nav className="category-grid" aria-label="Категории оборудования">
      <a href="#catalog" aria-current={category === 'all' ? 'page' : undefined}><span>Весь каталог</span><b>{groupSeries(data.items).length}</b></a>
      {data.categories.map(c => <a key={c.id} href={`#catalog/${c.id}`} aria-current={category === c.id ? 'page' : undefined}><span>{c.name}</span><b>{groupSeries(data.items.filter(item => item.category === c.id)).length}</b></a>)}
    </nav>
    </>}
    <section id="catalog-results" className="catalog-results">
      <div className="catalog-tools"><label className="catalog-search"><Search size={20}/><input aria-label="Поиск по моделям и характеристикам" value={query} onChange={e => changeQuery(e.target.value)} placeholder="Задача, модель или характеристика"/>{query && <button aria-label="Очистить поиск" onClick={() => changeQuery('')}><X size={18}/></button>}</label>
        <label><span className="sr-only">Серия оборудования</span><select value={series} onChange={e => {setSeries(e.target.value); setPage(1);}}><option value="all">Все серии</option>{seriesOptions.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
        <label><span className="sr-only">Сортировка</span><select value={sort} onChange={e => {setSort(e.target.value); setPage(1);}}><option value="default">По каталогу</option><option value="name">По названию</option></select></label>
      </div>
      <div className="results-meta"><span role="status">Серий найдено · {list.length}</span>{(query || series !== 'all') && <button onClick={reset}>Сбросить фильтры <X size={14}/></button>}<span>Страница {currentPage} из {pages}</span></div>
      <div className="products-grid">{list.slice((currentPage-1)*24, currentPage*24).map(variants => <ProductCard key={variants[0].id} item={variants[0]} variants={variants}/>)}</div>
      {!list.length && <div className="empty-results"><Search size={32}/><h2>Оборудование не найдено</h2><p>Попробуйте другую модель или сократите запрос.</p><button className="store-button" onClick={reset}>Сбросить фильтры</button></div>}
      {pages > 1 && <nav className="pagination" aria-label="Страницы каталога"><button disabled={currentPage === 1} onClick={() => turn(currentPage-1)} aria-label="Предыдущая страница"><ChevronLeft size={18}/></button>{Array.from({length:pages},(_,i)=>i+1).filter(n=>n===1||n===pages||Math.abs(n-currentPage)<=2).map((n,i,arr)=><span key={n}>{i>0&&n-arr[i-1]>1&&<span className="page-gap">…</span>}<button aria-current={n===currentPage?'page':undefined} onClick={()=>turn(n)}>{n}</button></span>)}<button disabled={currentPage===pages} onClick={()=>turn(currentPage+1)} aria-label="Следующая страница"><ChevronRight size={18}/></button></nav>}
    </section>
  </div>;
}

export function StoreProduct({ item, data }: { item: CatalogItem; data: CatalogData }) {
  const [photo, setPhoto] = useState(0);
  const [specQuery, setSpecQuery] = useState('');
  const category = data.categories.find(c=>c.id===item.category);
  const variants = data.items.filter(model => model.category === item.category && (item.seriesId ? model.seriesId === item.seriesId : model.id === item.id));
  const entries = Object.entries(item.specs).filter(([k,v])=>normalize(k+' '+v).includes(normalize(specQuery)));
  return <div className="store-shell">
    <nav className="breadcrumbs" aria-label="Навигация"><a href="#home">Главная</a><span>/</span><a href="#catalog">Каталог</a><span>/</span><a href={`#catalog/${item.category}`}>{category?.name}</a><span>/</span><span>{item.name}</span></nav>
    <div className="product-detail-grid"><section className="product-gallery" aria-label="Фотографии оборудования"><div className="product-main-photo"><ProductImage item={item} index={photo} eager/></div>{item.photos.length>1&&<div className="photo-thumbnails">{item.photos.map((src,i)=><button key={src} aria-label={`Фотография ${i+1}`} aria-pressed={i===photo} onClick={()=>setPhoto(i)}><img src={src} alt="" loading="lazy"/></button>)}</div>}{item.sharedPhoto&&<p className="photo-caption">Фото серии. Внешний вид зависит от комплектации.</p>}</section>
      <section className="product-overview"><p className="eyebrow">{category?.name}</p><h1>{item.name}</h1><p className="product-subtitle">{item.series}</p><span className="product-reference">Артикул {item.code}</span><dl className="overview-specs">{highlights(item).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><div className="quote-panel"><h2>Стоимость под вашу комплектацию</h2><p>Уточним задачи, оснащение и условия поставки, чтобы подготовить предложение.</p><a className="store-button primary" href={`#select/${item.id}`}>Подобрать комплектацию <ArrowRight size={18}/></a><a href="#specifications" onClick={e=>{e.preventDefault();document.getElementById('specifications')?.scrollIntoView();}} className="text-link">Все характеристики ↓</a></div></section>
    </div>
    <section id="specifications" className="spec-section"><div className="spec-heading"><div><p className="eyebrow">Подробно об оборудовании</p><h2>Технические характеристики</h2></div><label className="catalog-search"><Search size={18}/><input value={specQuery} onChange={e=>setSpecQuery(e.target.value)} placeholder="Найти параметр" aria-label="Поиск характеристики"/></label></div>
      {Object.keys(item.specs).length ? <><table className="full-specs"><caption className="sr-only">Характеристики {item.name}</caption><tbody>{entries.map(([key,value])=><tr key={key}><th scope="row">{key}</th><td>{value}</td></tr>)}</tbody></table>{!entries.length&&<p className="empty-results">Параметр не найден</p>}<p className="spec-note">Значения в квадратных скобках обозначают опции. Окончательная комплектация согласуется в предложении.</p></> : <p className="spec-note">Источник не содержит таблицы характеристик для этой позиции. Параметры уточняются при подборе.</p>}
    </section>

    {variants.length > 1 && <aside className="floating-variant animate-panel-in" aria-label="Выбор модели серии"><label htmlFor="series-model">Модель серии</label><select id="series-model" value={item.id} onChange={event => { window.location.hash = productURL(event.target.value); }} aria-describedby="series-model-current">{variants.map(model => <option key={model.id} value={model.id}>{model.name} · {model.code}</option>)}</select><span id="series-model-current">Параметры страницы соответствуют выбранной модели</span></aside>}
  </div>;
}
