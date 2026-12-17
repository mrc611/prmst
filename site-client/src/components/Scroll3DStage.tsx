import { useEffect, useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { SplitText } from 'gsap/SplitText';
import { LaserSceneManager } from '../three/LaserSceneManager';

gsap.registerPlugin(useGSAP, SplitText);

interface Props {
  onOpenCatalog: () => void;
}

function HeroTitle({ onOpenCatalog }: Props) {
  const copy = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const splits: SplitText[] = [];
      const intro = gsap.timeline({
        defaults: { ease: 'power3.out' },
        // Restore natural kerning and a single accessible text node per line.
        onComplete: () => splits.forEach(split => split.revert()),
      });
      const lines = copy.current!.querySelectorAll<HTMLElement>('.machine-hero-line');
      lines.forEach((line, index) => {
        const split = SplitText.create(line, { type: 'chars', tag: 'span', aria: 'auto' });
        splits.push(split);
        const { chars } = split;
        const at = index * .15;
        const stagger = { amount: .34, from: 'center' as const };
        intro.from(chars, {
          yPercent: 110, rotationX: -84, transformOrigin: '50% 100%', autoAlpha: 0,
          stagger, duration: .85, clearProps: 'transform,transformOrigin,opacity,visibility',
        }, at).from(chars, {
          color: '#e34635', duration: .52, ease: 'power2.inOut', stagger, clearProps: 'color',
        }, at);
      });
      intro.from('.machine-hero-description, .machine-hero-link', {
        autoAlpha: 0, y: 14, duration: .58, stagger: .09, clearProps: 'transform,opacity,visibility',
      }, .48);
      // Avoid prolonging partially revealed copy when shader compilation stalls a frame.
      const finish = window.setTimeout(() => intro.progress(1), intro.duration() * 1000 + 60);
      return () => window.clearTimeout(finish);
    }, copy);
    return () => media.revert();
  }, { scope: copy });

  return (
    <div ref={copy}>
      <h1 aria-label="Металлообрабатывающее оборудование">
        <span className="machine-hero-line">Металлообрабатывающее</span>{' '}
        <span className="machine-hero-line">оборудование</span>
      </h1>
      <p className="machine-hero-description">Поставляем, запускаем и поддерживаем — от первой детали до серийного производства.</p>
      <button type="button" className="machine-hero-link" onClick={onOpenCatalog}>
        Каталог оборудования <ArrowRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Scroll3DStage({ onOpenCatalog }: Props) {
  const section = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stage = section.current!;
    const container = viewport.current!;
    const copy = title.current!;
    let manager: LaserSceneManager | undefined;

    function updateCopy(progress: number) {
      // The title clears the machine before the corridor has left the frame.
      const t = Math.max(0, Math.min(1, (progress - .1) / .48));
      const fade = t * t * (3 - 2 * t);
      copy.style.opacity = String(1 - fade);
      copy.style.transform = `translateY(${-24 * fade}%)`;
      copy.inert = fade > .55;
    }

    function onScroll() {
      const travel = stage.offsetHeight - container.clientHeight;
      manager?.setScrollProgress(travel > 0 ? -stage.getBoundingClientRect().top / travel : 0);
    }

    function usePoster() {
      stage.classList.add('machine-static');
      container.classList.remove('scene-ready');
      updateCopy(0);
    }

    // Defer context creation so a transient Strict Mode mount is free.
    const frame = requestAnimationFrame(() => {
      try {
        manager = new LaserSceneManager(container, updateCopy, usePoster);
        onScroll();
      } catch (error) {
        console.error(error);
        usePoster();
      }
    });
    const dimensions = new ResizeObserver(onScroll);
    dimensions.observe(stage);
    dimensions.observe(container);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      dimensions.disconnect();
      window.removeEventListener('scroll', onScroll);
      manager?.dispose();
    };
  }, []);

  return (
    <section id="stage" ref={section} className="machine-stage" aria-label="Праймстанки">
      <div className="sticky top-0 h-dvh overflow-hidden">
        <div ref={viewport} className="machine-viewport absolute inset-0" aria-hidden="true" />
        <div ref={title} className="machine-hero">
          <HeroTitle onOpenCatalog={onOpenCatalog} />
        </div>
      </div>
    </section>
  );
}
