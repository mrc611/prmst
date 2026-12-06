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

  if (!window.gsap) return;
  const media = gsap.matchMedia();
  const hero = document.querySelector(".about-hero");
  let heroRevealed = false;
  media.add("(prefers-reduced-motion: no-preference)", () => {
    if (heroRevealed || window.scrollY >= hero.offsetHeight / 2 || (location.hash && location.hash !== "#top")) return;
    heroRevealed = true;

    const lines = Array.from(hero.querySelectorAll("[data-hero-line]"), line => [line, line.textContent]);
    const letters = [];
    for (const [line, text] of lines) {
      const split = document.createDocumentFragment();
      for (const part of text.split(/(\s+)/u)) {
        if (!part.trim()) {
          split.append(part);
          continue;
        }
        const word = document.createElement("span");
        word.className = "about-hero-word";
        for (const glyph of part) {
          const letter = document.createElement("span");
          letter.className = "about-hero-char";
          letter.textContent = glyph;
          letters.push(letter);
          word.append(letter);
        }
        split.append(word);
      }
      line.replaceChildren(split);
    }

    const restore = () => {
      for (const [line, text] of lines) line.textContent = text;
    };
    gsap.timeline({ defaults: { ease: "power4.out" }, onComplete: restore })
      .fromTo(letters, {
        yPercent: 112, rotationX: -68, rotationZ: -6, opacity: 0, filter: "blur(7px)",
        textShadow: "4px 0 0 #e97843, -4px 0 0 #69564e",
      }, {
        yPercent: 0, rotationX: 0, rotationZ: 0, opacity: 1, filter: "blur(0px)",
        textShadow: "0px 0 0 transparent, 0px 0 0 transparent", duration: .82, stagger: .035,
      }, 0)
      .from(hero.querySelectorAll(".about-hero-actions > a"), {
        y: 8, opacity: .5, duration: .4, stagger: .045, clearProps: "transform,opacity",
      }, .3);

    return restore;
  });

  media.add("(prefers-reduced-motion: no-preference)", () => {
    const slot = hero.querySelector("[data-word-slot]");
    const marker = slot.querySelector("[data-word-marker]");
    const wordWindow = slot.querySelector("[data-word-window]");
    const words = [...slot.querySelectorAll("[data-rotating-word]")];
    const toggle = hero.querySelector("[data-word-toggle]");
    const originals = words.map(word => word.textContent);
    let active = 0;
    let onScreen = false;
    let paused = false;
    let dwell;
    let transition;
    let observer;
    let resizeObserver;

    function markerScale(word) {
      const padding = Number.parseFloat(getComputedStyle(wordWindow).paddingLeft) || 0;
      return (word.offsetWidth + padding * 2) / Math.max(1, marker.offsetWidth);
    }

    function alignMarker() {
      gsap.set(marker, { scaleX: markerScale(words[active]) });
    }

    function schedule() {
      dwell?.kill();
      if (onScreen && !paused && !document.hidden && !transition) dwell = gsap.delayedCall(3.1, advance);
    }

    function advance() {
      const outgoing = words[active];
      active = (active + 1) % words.length;
      const incoming = words[active];
      incoming.hidden = false;
      transition = gsap.timeline({
        defaults: { ease: "power3.inOut" },
        onComplete() {
          outgoing.hidden = true;
          gsap.set([...outgoing.children, ...incoming.children], { clearProps: "transform,opacity" });
          alignMarker();
          transition = null;
          schedule();
        },
      });
      transition
        .to(outgoing.children, { yPercent: -80, rotationX: 38, opacity: 0, duration: .52, stagger: .021 }, 0)
        .to(marker, { scaleX: markerScale(incoming), duration: .84 }, 0)
        .fromTo(incoming.children, { yPercent: 84, rotationX: -42, opacity: 0 }, {
          yPercent: 0, rotationX: 0, opacity: 1, duration: .71, stagger: .028,
        }, .17);
    }

    function toggleRotation() {
      paused = !paused;
      toggle.textContent = paused ? "▷" : "Ⅱ";
      toggle.setAttribute("aria-label", paused ? "Запустить смену слова" : "Остановить смену слова");
      if (paused) transition?.progress(1);
      schedule();
    }

    const start = gsap.delayedCall(1.6, () => {
      words.forEach((word, index) => {
        word.replaceChildren(...Array.from(originals[index], glyph => {
          const letter = document.createElement("span");
          letter.textContent = glyph;
          return letter;
        }));
      });
      slot.dataset.rotatingReady = "";
      alignMarker();
      toggle.hidden = false;
      toggle.addEventListener("click", toggleRotation);
      document.addEventListener("visibilitychange", schedule);
      if ("ResizeObserver" in window) {
        resizeObserver = new ResizeObserver(() => { if (!transition) alignMarker(); });
        resizeObserver.observe(slot);
      }
      if ("IntersectionObserver" in window) {
        observer = new IntersectionObserver(([entry]) => {
          onScreen = entry.isIntersecting;
          schedule();
        }, { threshold: .35 });
        observer.observe(hero);
      } else {
        onScreen = true;
        schedule();
      }
    });

    return () => {
      start.kill();
      dwell?.kill();
      transition?.kill();
      observer?.disconnect();
      resizeObserver?.disconnect();
      toggle.hidden = true;
      toggle.textContent = "Ⅱ";
      toggle.setAttribute("aria-label", "Остановить смену слова");
      toggle.removeEventListener("click", toggleRotation);
      document.removeEventListener("visibilitychange", schedule);
      marker.style.removeProperty("transform");
      delete slot.dataset.rotatingReady;
      words.forEach((word, index) => {
        word.textContent = originals[index];
        word.hidden = index !== 0;
      });
    };
  });

  media.add({
    desktop: "(min-width: 651px)",
    compact: "(max-width: 650px)",
    motion: "(prefers-reduced-motion: no-preference)",
  }, context => {
    if (!context.conditions.motion) return;

    const { desktop } = context.conditions;
    const machine = document.querySelector("[data-machine]");
    const shadow = document.querySelector(".about-machine-shadow");
    const table = document.querySelector(".about-machine-table");
    const band = document.querySelector("[data-band]");
    const contact = document.getElementById("contact");
    if (!machine || !shadow || !table || !band || !contact) return;
    const machineMotion = gsap.timeline({ paused: true, defaults: { ease: "sine.inOut" } });
    machineMotion
      .fromTo(machine, { rotationX: -13, rotationY: -26 }, {
        rotationX: -15, rotationY: 46, xPercent: desktop ? 11 : 0, yPercent: 9, duration: 1,
      }, 0)
      .to(machine, { rotationX: -10, rotationY: 132, xPercent: desktop ? -16 : -4, yPercent: 4, duration: 1 })
      .to(machine, { rotationX: -15, rotationY: 226, xPercent: desktop ? 9 : 2, yPercent: 9, duration: 1 })
      .to(machine, { rotationX: -11, rotationY: 324, xPercent: desktop ? -14 : -4, yPercent: 13, duration: 1 })
      .to(table, { xPercent: 15, duration: .8 }, .12)
      .to(table, { xPercent: 0, duration: .9 }, .92)
      .to(shadow, { xPercent: desktop ? 11 : 0, yPercent: 15, scaleX: .84, duration: 1 }, 0)
      .to(shadow, { xPercent: desktop ? -16 : -4, yPercent: 7, scaleX: .94, duration: 1 }, 1)
      .to(shadow, { xPercent: desktop ? 9 : 2, yPercent: 15, scaleX: .84, duration: 1 }, 2)
      .to(shadow, { xPercent: desktop ? -14 : -4, yPercent: 22, scaleX: .98, duration: 1 }, 3);

    const moveBand = gsap.quickSetter(band, "x", "px");
    const clamp = gsap.utils.clamp(0, 1);
    const position = { progress: 0 };
    function measurePose() {
      const opening = clamp(window.scrollY / hero.offsetHeight);
      const remaining = clamp((window.scrollY - hero.offsetHeight) / (contact.offsetTop - hero.offsetHeight));
      const bandTop = band.parentElement.getBoundingClientRect().top;
      moveBand(-clamp(1 - bandTop / window.innerHeight) * window.innerWidth * .65);
      return opening * .25 + remaining * .75;
    }
    position.progress = measurePose();
    machineMotion.progress(position.progress);
    const coast = gsap.quickTo(position, "progress", {
      duration: 1.5, ease: "power2.out", onUpdate: () => machineMotion.progress(position.progress),
    });
    let targetProgress = position.progress;
    let frame = null;
    function pose() {
      frame = null;
      const progress = measurePose();
      if (progress === targetProgress) return;
      targetProgress = progress;
      coast(progress);
    }
    function update() {
      if (frame === null) frame = requestAnimationFrame(pose);
    }
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);

    const counters = Array.from(document.querySelectorAll("[data-count]"));
    const format = new Intl.NumberFormat("ru-RU");
    let observer;
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(items => {
        context.add(() => {
          for (const item of items) {
            if (!item.isIntersecting) continue;
            observer.unobserve(item.target);
            const target = item.target;
            const blur = target.hasAttribute("data-blur-reveal") ? { filter: "blur(10px)" } : {};
            gsap.from(target, { ...blur, y: 22, opacity: .45, duration: .7, ease: "power3.out", clearProps: "filter,opacity,transform" });
            for (const heading of target.querySelectorAll("[data-blur-reveal]")) {
              gsap.from(heading, { filter: "blur(10px)", duration: .8, ease: "power3.out", clearProps: "filter" });
            }
            for (const bar of target.querySelectorAll("[data-bar], [data-step]")) {
              const transform = bar.hasAttribute("data-bar") ? { scaleY: 0, transformOrigin: "bottom" }
                : { scaleX: 0, transformOrigin: "left" };
              gsap.from(bar, { ...transform, duration: .65, ease: "power2.out", clearProps: "transform,transformOrigin" });
            }
            for (const counter of target.querySelectorAll("[data-count]")) {
              const value = { current: 0 };
              gsap.to(value, {
                current: Number(counter.dataset.count), duration: .9, ease: "power2.out",
                onUpdate: () => { counter.textContent = format.format(Math.round(value.current)); },
              });
            }
          }
        });
      }, { threshold: .12 });
      for (const target of document.querySelectorAll("[data-reveal]")) observer.observe(target);
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      if (frame !== null) cancelAnimationFrame(frame);
      band.style.removeProperty("transform");
      for (const counter of counters) counter.textContent = format.format(Number(counter.dataset.count));
    };
  });
})();
