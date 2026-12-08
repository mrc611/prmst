(() => {
  const buttons = Array.from(document.querySelectorAll("[data-save]"));
  const entries = new Map(buttons.map(button => [
    button.dataset.save, document.getElementById(button.getAttribute("aria-describedby")),
  ]));
  const storageKey = "prime-about-selection";
  const count = document.querySelector("[data-saved-count]");
  const list = document.querySelector("[data-saved-list]");
  const empty = document.querySelector("[data-saved-empty]");
  const status = document.querySelector("[data-saved-status]");
  let saved = new Set();

  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(stored)) saved = new Set(stored.filter(id => entries.has(id)));
  } catch {
    // Saving remains available for this visit when the browser blocks storage.
  }

  function renderSelection() {
    for (const button of buttons) {
      const selected = saved.has(button.dataset.save);
      button.setAttribute("aria-pressed", String(selected));
      button.textContent = selected ? "Сохранено" : "Сохранить";
      button.hidden = false;
    }
    count.textContent = `· ${saved.size}`;
    count.hidden = false;
    list.replaceChildren();
    for (const id of saved) {
      const item = document.createElement("li");
      const link = entries.get(id).cloneNode(true);
      link.removeAttribute("id");
      item.append(link);
      list.append(item);
    }
    empty.hidden = saved.size > 0;
    list.hidden = saved.size === 0;
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const id = button.dataset.save;
      const removed = saved.delete(id);
      if (!removed) saved.add(id);
      try {
        localStorage.setItem(storageKey, JSON.stringify([...saved]));
      } catch {
        // The current selection remains in memory.
      }
      renderSelection();
      status.textContent = removed ? "Серия удалена из подбора" : "Серия добавлена в подбор";
    });
  }
  renderSelection();

})();

