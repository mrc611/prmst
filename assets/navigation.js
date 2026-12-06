{
  const model = /^#ps-\d{3}-\d{2}$/.test(location.hash)
    ? document.getElementById(location.hash.slice(1))
    : null;
  if (model) {
    const details = model.closest("details");
    if (details) details.open = true;
    requestAnimationFrame(() => model.scrollIntoView({ block: "nearest" }));
  }
  const menu = document.querySelector(".motion-nav");
  if (menu) {
    const trigger = menu.querySelector("summary");
    trigger.addEventListener("click", event => {
      menu.toggleAttribute("data-pointer", event.detail > 0);
    });
    document.addEventListener("click", event => {
      if (!menu.open) return;
      if (!menu.contains(event.target) || event.target.closest(".motion-nav-panel [data-open]")) {
        menu.open = false;
      }
    });
    document.addEventListener("keydown", event => {
      if (!menu.open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      menu.open = false;
      trigger.focus({ preventScroll: true });
    }, { capture: true });
  }

}
