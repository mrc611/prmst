/* One GSAP motion language for catalog and selector controls. */
(() => {
  if (!window.gsap) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches) return;

  const selector = [
    '.search-submit',
    '.outline',
    '.plain',
    '.chip',
    '.choice',
    '.suggestion',
    '.catalog-cta',
    '.catalog-tile',
    '.compare-toggle',
    '.task-example',
    '.catalog-filters button',
    '.catalog-detail summary'
  ].join(',');

  const HOVER = { y: -2, duration: 0.18, ease: 'power2.out', overwrite: 'auto' };
  const REST = { y: 0, scale: 1, duration: 0.22, ease: 'power2.out', overwrite: 'auto' };
  const PRESS = { scale: 0.97, duration: 0.09, ease: 'power2.out', overwrite: 'auto' };

  let active = null;

  const target = (event) => {
    const node = event.target instanceof Element ? event.target.closest(selector) : null;
    return node && !node.hasAttribute('disabled') && !node.closest('[inert]') ? node : null;
  };

  document.addEventListener('pointerover', (event) => {
    const node = target(event);
    if (!node || node === active || node.contains(event.relatedTarget)) return;
    if (active && active !== node) gsap.to(active, REST);
    active = node;
    gsap.to(node, HOVER);
  });

  document.addEventListener('pointerout', (event) => {
    const node = target(event);
    if (!node || node.contains(event.relatedTarget)) return;
    if (active === node) active = null;
    gsap.to(node, REST);
  });

  document.addEventListener('pointerdown', (event) => {
    const node = target(event);
    if (node) gsap.to(node, PRESS);
  });

  ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => {
    document.addEventListener(type, (event) => {
      const node = target(event);
      if (node) gsap.to(node, { scale: 1, duration: 0.16, ease: 'power2.out', overwrite: 'auto' });
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    const node = target(event);
    if (node) gsap.to(node, PRESS);
  });
  document.addEventListener('keyup', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    const node = target(event);
    if (node) gsap.to(node, { scale: 1, duration: 0.16, ease: 'power2.out', overwrite: 'auto' });
  });

  /* Cards that appear after filtering get the same intro as the first render. */
  const reveal = (root) => {
    const items = root.matches?.(selector) ? [root] : [];
    if (root.querySelectorAll) items.push(...root.querySelectorAll('.catalog-tile, .catalog-card, .choice'));
    if (!items.length) return;
    gsap.from(items.slice(0, 24), { y: 10, opacity: 0, duration: 0.3, ease: 'power2.out', stagger: 0.015, overwrite: 'auto' });
  };
  new MutationObserver((records) => {
    records.forEach((record) => record.addedNodes.forEach((node) => {
      if (node instanceof Element) reveal(node);
    }));
  }).observe(document.body, { childList: true, subtree: true });
})();
