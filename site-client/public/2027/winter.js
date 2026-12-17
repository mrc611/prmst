const cards = [...document.querySelectorAll('.gift')];
const result = document.querySelector('#result');
const confirm = document.querySelector('#confirm');
const copy = document.querySelector('#copy');
const light = document.querySelector('#light');
const guide = document.querySelector('#guide');
const motion = () => window.gsap && !matchMedia('(prefers-reduced-motion: reduce)').matches;
let selected;
let code;
light.hidden = false;
light.onclick = () => {
  light.parentElement.classList.add('lit');
  document.querySelector('#starwish').textContent = 'Пусть загаданное сбудется!';
  light.hidden = true;
};
function describe(card) {
  return card.querySelector('b').textContent + ' · ' + card.querySelector('span:not(.ornament)').textContent;
}
function reveal(index, savedCode, flip) {
  code = savedCode;
  const card = cards[index];
  cards.forEach((item, i) => {
    item.disabled = true;
    item.setAttribute('aria-pressed',String(i === index));
    item.querySelector('small').textContent = i === index ? code : 'Другая карточка';
  });
  card.classList.add('chosen');
  confirm.hidden = true;
  copy.hidden = false;
  guide.textContent = 'Выбранная скидка сохранена за вами.';
  result.textContent = 'Назовите менеджеру промокод '+code+'.';
  if (flip && motion()) {
    gsap.timeline().fromTo(card,{rotationY:-65},{rotationY:0,duration:.32,ease:'power3.out'})
      .from(copy,{y:4,opacity:0,duration:.18},.1);
  }
}
cards.forEach((card,index) => {
  card.setAttribute('aria-pressed','false');
  card.onclick = (event) => {
    selected = index;
    cards.forEach((item,i) => {
      item.setAttribute('aria-pressed',String(i===index));
      item.querySelector('small').textContent = i === index ? '✓ Выбрано' : 'Выбрать';
    });
    result.textContent = describe(card);
    confirm.hidden = false;
    if (motion() && event.detail) gsap.fromTo(card,{y:2},{y:0,duration:.16,overwrite:'auto'});
  };
});
confirm.onclick = async event => {
  if (selected === undefined || confirm.disabled) return;
  const pointer = event.detail > 0;
  confirm.disabled = true;
  cards.forEach(card => card.disabled = true);
  result.textContent = 'Сохраняем ваш выбор…';
  try {
    const response = await fetch(location.pathname+'/choose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({choice:selected})});
    if (!response.ok) throw Error();
    const saved = await response.json();
    reveal(saved.choice,saved.selected.code,pointer);
    copy.focus({preventScroll:true});
  } catch {
    result.textContent = 'Не удалось получить промокод. Повторите подтверждение.';
    cards.forEach(card => card.disabled = false);
  } finally {confirm.disabled = false;}
};
copy.onclick = async () => {
  try {await navigator.clipboard.writeText(code);copy.textContent = '✓ Промокод скопирован';}
  catch {result.textContent = 'Выделите и скопируйте код '+code+'.';}
};
const saved = cards.findIndex(card => card.dataset.code);
if (saved !== -1) reveal(saved,cards[saved].dataset.code,false);
else if (motion()) gsap.from(cards,{y:9,stagger:.05,duration:.3,ease:'power3.out'});
