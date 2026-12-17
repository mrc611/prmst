const cards = [...document.querySelectorAll('.gift')];
const result = document.querySelector('#result');
const copy = document.querySelector('#copy');
const light = document.querySelector('#light');
const animate = () => window.gsap && !matchMedia('(prefers-reduced-motion: reduce)').matches;
light.hidden = false;
light.onclick = () => {
  light.parentElement.classList.add('lit');
  document.querySelector('figcaption').textContent = 'Пусть загаданное сбудется!';
  light.hidden = true;
};
if (animate()) gsap.from(cards, {y:18, rotation:2, stagger:.12, duration:.65, ease:'power2.out'});
function reveal(card, code, flip) {
  function show() {
    card.classList.add('chosen');
    card.querySelector('small').textContent = code;
    cards.filter(other => other !== card).forEach(other => other.querySelector('small').textContent = 'Выбор сделан');
    result.textContent = 'Ваша скидка закреплена. Назовите менеджеру промокод '+code+'.';
    copy.hidden = false;
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(code); copy.textContent = 'Промокод скопирован'; }
      catch { result.textContent = 'Выделите и скопируйте промокод '+code; }
    };
  }
  if (flip && animate()) {
    gsap.timeline().to(card,{rotationY:90,duration:.22}).call(show)
      .fromTo(card,{rotationY:-90},{rotationY:0,duration:.4,ease:'back.out(1.2)',immediateRender:false});
  } else show();
}
cards.forEach((card,choice) => {
  if (card.dataset.code) reveal(card,card.dataset.code,false);
  card.onpointerdown = () => { if (animate()) gsap.to(card,{scale:.96,duration:.1}); };
  card.onpointerup = card.onpointerleave = card.onpointercancel = () => {
    if (animate()) gsap.to(card,{scale:1,duration:.22,overwrite:'auto'});
  };
  card.onclick = async () => {
    cards.forEach(item => item.disabled = true);
    result.textContent = 'Сохраняем ваш выбор…';
    try {
      const response = await fetch(location.pathname+'/choose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({choice})});
      if (!response.ok) throw Error();
      const saved = await response.json();
      reveal(cards[saved.choice],saved.selected.code,true);
    } catch {
      result.textContent = 'Не удалось получить промокод. Повторите нажатие или обновите страницу.';
      cards.forEach(item => item.disabled = false);
    }
  };
});
