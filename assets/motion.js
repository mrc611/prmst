/* Prime Stanki — motion layer: CSS keyframes + IntersectionObserver.
   Animation only on hero elements. No external library. */
(function () {
  "use strict";
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var selectors = ["#question", ".hero", "[data-hero]", "#intro", ".task-label", ".search-row", ".task-guidance", ".choice-heading"];
  var seen = new Set();
  var targets = [];
  selectors.forEach(function (s) {
    document.querySelectorAll(s).forEach(function (el) {
      if (seen.has(el)) return;
      seen.add(el);
      targets.push(el);
    });
  });
  if (!targets.length) return;

  targets.forEach(function (el, i) {
    el.style.animationDelay = (0.08 + i * 0.06) + "s";
  });

  if (!("IntersectionObserver" in window)) {
    targets.forEach(function (el) { el.classList.add("prime-hero-anim"); });
    return;
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add("prime-hero-anim");
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
  targets.forEach(function (el) { io.observe(el); });
})();