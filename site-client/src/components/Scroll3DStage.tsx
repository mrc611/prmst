import { useEffect, useRef } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { LaserSceneManager } from '../three/LaserSceneManager';

gsap.registerPlugin(useGSAP);

const desktop = new URL('../assets/showroom-desktop.webp', import.meta.url).href;
const tablet = new URL('../assets/showroom-tablet.webp', import.meta.url).href;
const phone = new URL('../assets/showroom-phone.webp', import.meta.url).href;

export function Scroll3DStage() {
  const section = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const poster = useRef<HTMLImageElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const entrance = useRef<gsap.core.Timeline | null>(null);
  const exit = useRef<gsap.core.Timeline | null>(null);

  useGSAP(() => {
    const loader = document.getElementById('prime-loader')!;
    const root = document.getElementById('root')!;
    const unlock = () => {
      loader.hidden = true;
      root.inert = false;
    };
    loader.hidden = false;
    root.inert = true;

    // Prepare the intro behind the cover. Only the first rendered frame starts it.
    entrance.current = gsap.timeline({ paused: true })
      .to(loader.querySelector('.prime-track span'), { scaleX: 1, duration: .22, ease: 'power2.out' })
      .to(loader.querySelector('.prime-sign'), { opacity: 0, y: -6, duration: .22, ease: 'power2.in' }, .08)
      .to(loader, { opacity: 0, duration: .38, ease: 'sine.inOut', onComplete: unlock }, .18)
      .from('.machine-hero-line', {
        yPercent: 110, opacity: 0, duration: .78, stagger: .09, ease: 'power4.out',
        clearProps: 'transform,opacity',
      }, .36)
      .from('.machine-hero-description, .machine-actions', {
        opacity: 0, y: 9, duration: .52, stagger: .07, ease: 'power3.out',
        clearProps: 'transform,opacity',
      }, .62);

    exit.current = gsap.timeline({ paused: true })
      .to('.machine-caption', { autoAlpha: 0, y: -10, duration: .72, ease: 'sine.inOut' }, 0)
      .to('h1', { autoAlpha: 0, scale: .975, duration: 1, ease: 'sine.inOut' }, 0);

    return () => {
      unlock();
      entrance.current = exit.current = null;
    };
  }, { scope: title });

  useEffect(() => {
    const stage = section.current!;
    const container = viewport.current!;
    const copy = title.current!;
    const image = poster.current!;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let manager: LaserSceneManager | undefined;
    let fallback = false;
    let opened = false;
    let disposed = false;
    let travel = 0;
    let zoom = 0;
    let lift = 0;

    function reveal() {
      if (disposed || opened) return;
      opened = true;
      window.clearTimeout(timeout);
      if (motion.matches) entrance.current?.progress(1);
      else entrance.current?.play();
    }

    function updateCopy(progress: number) {
      const t = gsap.utils.clamp(0, 1, progress / .55);
      exit.current?.progress(t);
      copy.inert = t > .55;
    }

    function onScroll() {
      const progress = travel > 0 ? gsap.utils.clamp(0, 1, window.scrollY / travel) : 0;
      if (!fallback) {
        manager?.setScrollProgress(progress);
        return;
      }
      updateCopy(progress);
      const t = progress * progress * (3 - 2 * progress);
      image.style.transform = t ? `translateY(${-lift * t}%) scale(${1 + zoom * t})` : '';
    }

    function resize() {
      travel = stage.offsetHeight - container.clientHeight;
      const aspect = container.clientWidth / container.clientHeight;
      [zoom, lift] = aspect <= 2 / 3 ? [.155, 6] : aspect <= 1.25 ? [.31, 14] : [.43, 19.5];
      onScroll();
    }

    function usePoster() {
      if (disposed || fallback) return;
      fallback = true;
      stage.dataset.still = '';
      manager?.dispose();
      manager = undefined;
      resize();
      void image.decode().then(reveal, reveal);
    }

    // A failed request or context must never keep the rest of the site locked.
    const timeout = window.setTimeout(() => {
      usePoster();
      reveal();
    }, 8500);
    const frame = requestAnimationFrame(() => {
      if (motion.matches) return usePoster();
      try {
        manager = new LaserSceneManager(container, updateCopy, usePoster, reveal);
        resize();
      } catch {
        usePoster();
      }
    });
    const dimensions = new ResizeObserver(resize);
    dimensions.observe(stage);
    dimensions.observe(container);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      dimensions.disconnect();
      window.removeEventListener('scroll', onScroll);
      manager?.dispose();
    };
  }, []);

  return (
    <section id="stage" ref={section} className="machine-stage" aria-label="Праймстанки">
      <div className="sticky top-0 h-dvh overflow-hidden">
        <div ref={viewport} className="machine-viewport absolute inset-0" aria-hidden="true">
          <picture>
            <source media="(max-aspect-ratio: 2/3)" srcSet={phone} />
            <source media="(max-aspect-ratio: 5/4)" srcSet={tablet} />
            <img className="machine-poster" ref={poster} src={desktop} alt="" decoding="async" />
          </picture>
        </div>
        <div ref={title} className="machine-hero">
          <h1>
            <span className="machine-line-mask"><span className="machine-hero-line">Станки с ЧПУ</span></span>{' '}
            <span className="machine-line-mask"><span className="machine-hero-line">для металлообработки</span></span>
          </h1>
          <div className="machine-caption">
            <p className="machine-hero-description">Подберём станок под вашу задачу, доставим и запустим на производстве.</p>
            <div className="machine-actions">
              <button type="button" className="machine-hero-link" onClick={() => document.getElementById('task-search')?.focus({ preventScroll: true })}>
                <Search size={16} aria-hidden="true" /> Описать задачу
              </button>
              <a className="machine-hero-link" href="#catalog">
                Открыть каталог <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
