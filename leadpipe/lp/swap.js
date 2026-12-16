// swap.js — подмена телефонов на своих страницах по конфигу с edge.
(async () => {
  const cfg = await (await fetch('/lp/config.json', {credentials: 'same-origin'})).json();
  const re = /(?:\+7|8)[\s\-()]?\d{3}[\s\-)]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}/g;
  const walk = (n) => {
    if (n.nodeType === 3 && re.test(n.data)) n.data = n.data.replace(re, cfg.phone);
    else if (n.nodeType === 1 && !/SCRIPT|STYLE/.test(n.tagName)) n.childNodes.forEach(walk);
  };
  walk(document.body);
  document.querySelectorAll('a[href^="tel:"]').forEach(a => {
    a.href = 'tel:' + cfg.phone;
    a.addEventListener('click', () => navigator.sendBeacon('/lp/call', JSON.stringify({p: location.pathname})));
  });
})();
