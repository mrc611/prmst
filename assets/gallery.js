/* Product photo gallery: one stage, thumbnails and GSAP crossfades. */
(() => {
  document.querySelectorAll('[data-gallery]').forEach((gallery) => {
    const image = gallery.querySelector('[data-gallery-image]');
    const thumbs = [...gallery.querySelectorAll('[data-gallery-thumb]')];
    const counter = gallery.querySelector('[data-gallery-count]');
    const sources = thumbs.map((thumb) => thumb.querySelector('img')?.getAttribute('src')).filter(Boolean);
    if (!image || sources.length < 2) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let index = 0;
    let busy = false;

    const paint = (next, direction) => {
      if (busy || next === index) return;
      busy = true;
      const target = sources[next];
      const apply = () => {
        image.src = target;
        image.alt = `Фото ${next + 1}`;
      };
      if (counter) counter.textContent = `${next + 1} / ${sources.length}`;
      thumbs.forEach((thumb, position) => {
        const active = position === next;
        thumb.classList.toggle('is-active', active);
        thumb.setAttribute('aria-pressed', String(active));
      });
      index = next;
      if (reduced || !window.gsap) {
        apply();
        busy = false;
        return;
      }
      gsap.timeline({ defaults: { ease: 'power2.out' }, onComplete: () => { busy = false; } })
        .to(image, { opacity: 0, x: direction * 10, duration: 0.16 })
        .add(apply)
        .fromTo(image, { opacity: 0, x: direction * -14 }, { opacity: 1, x: 0, duration: 0.24 });
    };

    const step = (delta) => paint((index + delta + sources.length) % sources.length, Math.sign(delta) || 1);
    gallery.querySelector('[data-gallery-prev]')?.addEventListener('click', () => step(-1));
    gallery.querySelector('[data-gallery-next]')?.addEventListener('click', () => step(1));
    thumbs.forEach((thumb, position) => thumb.addEventListener('click', () => paint(position, position > index ? 1 : -1)));
    gallery.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
    });
  });
})();
