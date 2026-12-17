// The HTML contains the login screen, so a failed module never leaves it empty.
try {
  await import('./app.js');
} catch (error) {
  console.error('CRM startup failed', error);
  const status = document.querySelector('#startup-status') || document.querySelector('#message');
  status.textContent = 'Не удалось загрузить CRM. Повторите загрузку страницы.';
  status.setAttribute('role', 'alert');
  const retry = document.querySelector('#startup-retry');
  if (retry) {
    retry.hidden = false;
    retry.onclick = () => location.reload();
  }
}
