import React, { useCallback, useEffect, useRef, useState } from 'react';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Scene state each screen shows behind its content. */
export const SCREEN_SCENE_PROGRESS = [0.02, 0.34, 0.5, 0.94];

interface Props {
  containerRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode[];
  onScrollState: (d: number, active: number) => void;
}

/**
 * A stack of full-viewport screens. Scrolling tips the current screen down and
 * away in 3D while the next one rises from below — like falling through a page.
 */
export const ScreenStack: React.FC<Props> = ({ containerRef, children, onScrollState }) => {
  const [d, setD] = useState(0);
  const cb = useRef(onScrollState);
  cb.current = onScrollState;
  const count = children.length;

  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = containerRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Ignore scroll positions outside this stack (the home stage owns the scene there).
      if (r.top > 0 || r.bottom < 0) return;
      const next = clamp(-r.top / Math.max(1, window.innerHeight), 0, Math.max(0.001, count - 1));
      setD((prev) => (Math.abs(prev - next) > 0.0005 ? next : prev));
      cb.current(next, Math.round(next));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [containerRef, count]);

  const styleFor = useCallback((i: number): React.CSSProperties => {
    const rel = d - i;
    let transform: string;
    let opacity: number;
    if (rel > 0) {
      const t = Math.min(rel, 2);
      transform = `translateY(${t * 55}vh) scale(${1 - t * 0.16}) rotateX(${t * 34}deg)`;
      opacity = Math.max(0, 1 - rel * 1.25);
    } else if (rel < 0) {
      const t = Math.min(-rel, 2);
      transform = `translateY(${t * 58}vh) scale(${0.88 + (1 - Math.min(t, 1)) * 0.12})`;
      opacity = t > 0.98 ? 0 : 0.35;
    } else {
      transform = 'translateY(0) scale(1) rotateX(0deg)';
      opacity = 1;
    }
    return {
      transform,
      opacity,
      zIndex: 50 - i,
      pointerEvents: Math.abs(rel) < 0.45 ? 'auto' : 'none',
      transformOrigin: '50% 100%',
      backfaceVisibility: 'hidden',
      willChange: 'transform, opacity',
    };
  }, [d]);

  return (
    <section id="screens" ref={containerRef} className="relative" style={{ height: `${count * 100}vh` }}>
      <div className="sticky top-0 h-screen w-full overflow-hidden" style={{ perspective: '1400px', transformStyle: 'preserve-3d' }}>
        {children.map((child, i) => (
          <div key={i} className="absolute inset-0" style={styleFor(i)}>{child}</div>
        ))}
      </div>
    </section>
  );
};
