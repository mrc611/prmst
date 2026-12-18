import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { Navbar, Logo, type NavTarget } from './components/Navbar';
import { Scroll3DStage } from './components/Scroll3DStage';
import { StoreCatalog, StoreProduct } from './components/StoreCatalog';
import { type CatalogData } from './data/catalog';
import { useSmoothScroll } from './hooks/useSmoothScroll';

function route() {
  const [path, params] = window.location.hash.slice(1).split('?');
  const [page, id = 'all'] = path.split('/');
  return { page: page || 'home', id: decodeURIComponent(id), query: new URLSearchParams(params).get('q') || '' };
}
export default function App() {
  useSmoothScroll();
  const [location, setLocation] = useState(route);
  const [content, setContent] = useState({title:'Оборудование, которое работает на ваш результат.',description:'Подбираем станки под вашу задачу. Поставка, запуск и сервис.'});
  useEffect(()=>{fetch('/store/content.json').then(r=>r.ok?r.json():Promise.reject()).then(setContent).catch(()=>{});},[]);
  const [data, setData] = useState<CatalogData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const home = location.page === 'home';
  const loadCatalog = useCallback(() => {
    setLoadError(false);
    fetch('/store/catalog.json').then(r=>{if(!r.ok)throw new Error('Catalog unavailable');return r.json();}).then(setData).catch(()=>setLoadError(true));
  }, []);
  useEffect(loadCatalog, [loadCatalog]);
  useEffect(() => {
    const update = () => { const previous = location.page; const next = route(); setLocation(next); if (!(previous === 'product' && next.page === 'product')) window.scrollTo({top:0,behavior:'instant'}); };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, [location.page]);
  const navigate = (target: NavTarget) => { window.location.hash = target === 'contact' ? 'select' : target; };
  const selected = data?.items.find(i=>i.id===location.id);
  useEffect(()=>{document.title = selected && location.page==='product' ? `${selected.name} — Праймстанки` : `${home?'Станки с ЧПУ для металлообработки':location.page==='catalog'?'Каталог оборудования':'Подбор оборудования'} — Праймстанки`;},[home, location.page, selected]);
  return <div className="store-app min-h-screen bg-ps-bg text-ps-ink">
    <a className="skip-link" href="#content" onClick={e=>{e.preventDefault();document.getElementById('content')?.focus();}}>Перейти к содержимому</a>
    <Navbar onNavigate={navigate} catalog={data} home={home}/>
    <main id="content" tabIndex={-1} className={home?'relative z-10':'relative pt-28'}>
      {home&&<><Scroll3DStage/>
        <section className="home-followup"><div><p className="eyebrow">Праймстанки · от задачи до запуска</p><h2>{content.title}</h2><p>{content.description}</p><div className="home-actions"><a className="store-button primary" href="#catalog">Открыть каталог <ArrowRight size={18}/></a><a className="store-button" href="#select">Подобрать оборудование <ArrowUpRight size={18}/></a></div></div><div className="service-list">{[['01','Подбор','От материала и чертежа — к подходящему станку.'],['02','Поставка','Согласуем комплектацию, логистику и сроки.'],['03','Запуск и сервис','Пусконаладка, обучение и поддержка производства.']].map(([n,title,copy])=><div key={n}><span>{n}</span><div><h3>{title}</h3><p>{copy}</p></div></div>)}</div></section></>}
      {!home&&!data&&<div className="store-shell loading-catalog" role="status">{loadError?<><p>Не удалось загрузить каталог.</p><button className="store-button" onClick={loadCatalog}>Повторить</button></>:<p>Загружаем каталог оборудования…</p>}</div>}
      {data&&location.page==='catalog'&&<div key={location.id + '/' + location.query} className="animate-page-in"><StoreCatalog data={data} category={location.id} initialQuery={location.query}/></div>}
      {data&&location.page==='product'&&(selected?<div key={selected.id} className="animate-page-in"><StoreProduct item={selected} data={data}/></div>:<div className="store-shell empty-results"><h1>Модель не найдена</h1><a href="#catalog" className="store-button">Перейти в каталог</a></div>)}
      {data&&location.page==='select'&&<section className="store-shell selection-screen animate-page-in"><p className="eyebrow">Начните с технологии</p><h1>{selected?`Подбор комплектации ${selected.name}`:'Что нужно вашему производству?'}</h1><p>Выберите направление. В каталоге можно уточнить серию и найти оборудование по размеру, мощности или системе ЧПУ.</p>{selected&&<a href={`#catalog/${selected.category}`} className="store-button primary">Сравнить оборудование этой категории <ArrowRight size={18}/></a>}<div className="selection-grid">{data.categories.map(c=><a href={`#catalog/${c.id}`} key={c.id}><span>{c.count} позиций</span><h2>{c.name}</h2><ArrowUpRight size={22}/></a>)}</div></section>}
    </main>
    <footer className="store-footer"><Logo/><p>Оборудование для производства.<br/>Поставка, запуск и сервис.</p><nav aria-label="Навигация в подвале"><a href="#home">Главная</a><a href="#catalog">Каталог</a><a href="#select">Подбор станка</a></nav><span>© {new Date().getFullYear()} Праймстанки</span></footer>
  </div>;
}
