import { Component, createElement, createRoot } from "./react-api.mjs";
import { MotionConfig } from "./motion-api.mjs";
import MotionMinimalNav from "./components/motion-minimal-nav.mjs";

class NavigationBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const mount = document.querySelector("[data-framer-nav]");
if (mount) {
  const slot = mount.parentElement;
  const root = createRoot(mount);
  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  const component = () => mount.querySelector(".framer-j96fU");
  const toggle = () => mount.querySelector('[data-framer-name="Menu Toggle"]');
  const isOpen = () => Boolean(component()?.dataset.framerName?.endsWith("Open"));

  function render() {
    root.render(createElement(NavigationBoundary, null,
      createElement(MotionConfig, { reducedMotion: "user", skipAnimations: motionPreference.matches },
        createElement(MotionMinimalNav, { variant: "Light Closed", showClock: true })
      )
    ));
  }

  function sync() {
    const button = toggle();
    slot.toggleAttribute("data-framer-ready", Boolean(button));
    mount.inert = !button;
    if (!button) return;
    button.setAttribute("role", "button");
    button.setAttribute("aria-expanded", String(isOpen()));
    button.setAttribute("aria-label", isOpen() ? "Закрыть меню" : "Открыть меню");
    const panel = mount.querySelector('[data-framer-name="Menu Panel"]');
    if (panel) {
      panel.id = "original-navigation-panel";
      panel.setAttribute("role", "navigation");
      panel.setAttribute("aria-label", "Основная навигация");
      panel.inert = !isOpen();
      button.setAttribute("aria-controls", panel.id);
    }
    const active = slot.dataset.navSection;
    const path = { catalog: "/catalog/", stock: "/stock/", about: "/about/" }[active] || "/";
    for (const row of mount.querySelectorAll('[data-framer-name^="Menu Link"],[data-framer-name^="Legal Link"]')) {
      const [link, ...animatedCopies] = row.querySelectorAll("a[href]");
      if (link?.getAttribute("href") === path) link.setAttribute("aria-current", "true");
      for (const copy of animatedCopies) {
        copy.tabIndex = -1;
        copy.setAttribute("aria-hidden", "true");
      }
    }
  }

  const observer = new MutationObserver(sync);
  observer.observe(mount, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-framer-name"] });
  motionPreference.addEventListener("change", render);

  document.addEventListener("pointerdown", event => {
    if (isOpen() && !mount.contains(event.target)) component()?.dispatchEvent(new Event("prime:close-nav"));
  });
  document.addEventListener("keydown", event => {
    const button = toggle();
    if (button?.contains(event.target) && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) component()?.dispatchEvent(new Event("prime:toggle-nav"));
      return;
    }
    if (event.key !== "Escape" || !isOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    component()?.dispatchEvent(new Event("prime:close-nav"));
    button?.focus({ preventScroll: true });
  }, { capture: true });

  render();
}
