import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { Navbar, Logo, type NavTarget } from './components/Navbar';
import { Scroll3DStage } from './components/Scroll3DStage';
import { StoreCatalog, StoreProduct } from './components/StoreCatalog';
import { type CatalogData } from './data/catalog';
import { LaserSceneManager } from './three/LaserSceneManager';
import { getScene, publishTelemetry, registerScene } from './three/sceneApi';

function route() {
  const [page = 'home', id = 'all'] = window.location.hash.slice(1).split('/');
  return { page: page || 'home', id: decodeURIComponent(id) };
}
export default function App() {
  const [location, setLocation] = useState(route);
  const [content, setContent] = useState({title:'Оборудование, которое работает на ваш результат.',description:'Подбираем станки под вашу задачу. Поставка, запуск и сервис.'});
  useEffect(()=>{fetch('/store/content.json').then(r=>r.ok?r.json():Promise.reject()).then(setContent).catch(()=>{});},[]);
  const [data, setData] = useState<CatalogData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [progress, setProgress] = useState(0);
  const [sceneError, setSceneError] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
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
  }, []);
  const navigate = (target: NavTarget) => { window.location.hash = target === 'contact' ? 'select' : target; };
  useEffect(() => {
    if (!home || !sceneRef.current) return;
    setSceneError(false);
    let manager: LaserSceneManager | null = null;
    try {
      manager = new LaserSceneManager(sceneRef.current, publishTelemetry, undefined, () => setSceneError(true));
      registerScene(manager);
      manager.setScrollProgress(0);
    } catch (error) { console.error(error); setSceneError(true); }
    return () => {registerScene(null); manager?.dispose();};
  }, [home]);
  const onProgress = useCallback((value: number) => {setProgress(value); getScene()?.setScrollProgress(value);}, []);
  const jumpToChapter = useCallback((anchor: number) => {
    const stage = stageRef.current;
    if (stage) window.scrollTo({top:stage.getBoundingClientRect().top+window.scrollY+Math.max(1,stage.offsetHeight-window.innerHeight)*anchor,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }, []);
  const selected = data?.items.find(i=>i.id===location.id);
  useEffect(()=>{document.title = selected && location.page==='product' ? `${selected.name} — Праймстанки` : `${home?'Металлообрабатывающее оборудование':location.page==='catalog'?'Каталог оборудования':'Подбор оборудования'} — Праймстанки`;},[home, location.page, selected]);
  return <div className="store-app min-h-screen bg-ps-bg text-ps-ink">
    <a className="skip-link" href="#content" onClick={e=>{e.preventDefault();document.getElementById('content')?.focus();}}>Перейти к содержимому</a>
    {home&&<div ref={sceneRef} className="fixed inset-0 z-0"/>}
    <Navbar progress={home?progress:0} onNavigate={navigate} catalog={data}/>
    <main id="content" tabIndex={-1} className={home?'relative z-10':'relative pt-28'}>
      {home&&<><Scroll3DStage stageRef={stageRef} onProgress={onProgress} onJumpToChapter={jumpToChapter} onOpenCatalog={()=>navigate('catalog')} onOpenSelector={()=>navigate('select')}/>
        {sceneError&&<p role="alert" className="scene-error">3D-сцена недоступна. Проверьте поддержку WebGL в браузере.</p>}
        <section className="home-followup"><div><p className="eyebrow">Праймстанки · от задачи до запуска</p><h2>{content.title}</h2><p>{content.description}</p><div className="home-actions"><a className="store-button primary" href="#catalog">Открыть каталог <ArrowRight size={18}/></a><a className="store-button" href="#select">Подобрать оборудование <ArrowUpRight size={18}/></a></div></div><div className="service-list">{[['01','Подбор','От материала и чертежа — к подходящему станку.'],['02','Поставка','Согласуем комплектацию, логистику и сроки.'],['03','Запуск и сервис','Пусконаладка, обучение и поддержка производства.']].map(([n,title,copy])=><div key={n}><span>{n}</span><div><h3>{title}</h3><p>{copy}</p></div></div>)}</div></section></>}
      {!home&&!data&&<div className="store-shell loading-catalog" role="status">{loadError?<><p>Не удалось загрузить каталог.</p><button className="store-button" onClick={loadCatalog}>Повторить</button></>:<p>Загружаем каталог оборудования…</p>}</div>}
      {data&&location.page==='catalog'&&<StoreCatalog key={location.id} data={data} category={location.id}/>}
      {data&&location.page==='product'&&(selected?<StoreProduct key={selected.id} item={selected} data={data}/>:<div className="store-shell empty-results"><h1>Модель не найдена</h1><a href="#catalog" className="store-button">Перейти в каталог</a></div>)}
      {data&&location.page==='select'&&<section className="store-shell selection-screen"><p className="eyebrow">Начните с технологии</p><h1>{selected?`Подбор комплектации ${selected.name}`:'Что нужно вашему производству?'}</h1><p>Выберите направление. В каталоге можно уточнить серию и найти оборудование по размеру, мощности или системе ЧПУ.</p>{selected&&<a href={`#catalog/${selected.category}`} className="store-button primary">Сравнить оборудование этой категории <ArrowRight size={18}/></a>}<div className="selection-grid">{data.categories.map(c=><a href={`#catalog/${c.id}`} key={c.id}><span>{c.count} позиций</span><h2>{c.name}</h2><ArrowUpRight size={22}/></a>)}</div></section>}
    </main>
    <footer className="store-footer"><Logo/><p>Оборудование для производства.<br/>Поставка, запуск и сервис.</p><nav aria-label="Навигация в подвале"><a href="#home">Главная</a><a href="#catalog">Каталог</a><a href="#select">Подбор станка</a></nav><span>© {new Date().getFullYear()} Праймстанки</span></footer>
  </div>;
}
