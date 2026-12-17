// Import the CRM's active embedded release through its same-origin alias.
import '/crm-core-bootstrap.js';
const nav = document.querySelector('#nav');
function attachGreetingLink() {
  if (document.body.dataset.view !== 'workspace' || !nav.children.length || nav.querySelector('[data-key="greetings"]')) return;
  const link = document.createElement('button');
  link.type = 'button';
  link.dataset.key = 'greetings';
  link.textContent = 'Открытки 2027';
  link.onclick = () => location.assign('/greetings');
  nav.append(link);
}
if (nav) {
  new MutationObserver(attachGreetingLink).observe(nav,{childList:true});
  attachGreetingLink();
}
