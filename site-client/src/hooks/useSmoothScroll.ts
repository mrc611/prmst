import { useEffect } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

export function useSmoothScroll() {
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference) and (any-pointer: fine)');
    let scroll: Lenis | undefined;
    const configure = () => {
      scroll?.destroy();
      scroll = motion.matches
        ? new Lenis({ autoRaf: true, lerp: .16, syncTouch: false })
        : undefined;
    };
    // Drop wheel momentum before moving between the showroom and the catalog.
    const reset = () => scroll?.reset();
    configure();
    motion.addEventListener('change', configure);
    window.addEventListener('hashchange', reset);
    return () => {
      window.removeEventListener('hashchange', reset);
      motion.removeEventListener('change', configure);
      scroll?.destroy();
    };
  }, []);
}
