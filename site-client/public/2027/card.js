const recipient = new URLSearchParams(location.hash.slice(1)).get('to')?.trim();
if (recipient && recipient.length <= 60) document.querySelector('#recipient').textContent = recipient + '!';
const light = document.querySelector('#light');
light.hidden = false;
light.onclick = () => {
  light.parentElement.classList.add('lit');
  document.querySelector('figcaption').textContent = 'Пусть загаданное сбудется!';
  light.hidden = true;
};
const copy = document.querySelector('#copy');
copy.hidden = false;
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText('ЁЛКА2027');
    document.querySelector('#status').textContent = 'Код скопирован';
  } catch {
    document.querySelector('#status').textContent = 'Выделите и скопируйте код выше';
  }
};
