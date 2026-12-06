{
  const consentKey = "prime-analytics-consent";
  const config = document.querySelector('meta[name="prime-analytics"]');
  const counter = Number(config?.content);
  let choice;
  let session;
  let banner;
  const experiment = document.querySelector("#start-experiment");
  if (config && experiment) {
    try {
      const { id, titles } = JSON.parse(experiment.textContent);
      let cohort = sessionStorage.getItem("prime-experiment-" + id);
      if (cohort !== "a" && cohort !== "b") {
        cohort = crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? "a" : "b";
        sessionStorage.setItem("prime-experiment-" + id, cohort);
      }
      window.primeExperiment = { cohort, title: titles[cohort === "a" ? 0 : 1] };
    } catch {}
  }
  try { choice = localStorage.getItem(consentKey); } catch {}

  function enableMetrika() {
    if (!counter || window.ym) return;
    window.ym = (...args) => { (window.ym.a ||= []).push(args); };
    window.ym.l = Date.now();
    window.ym(counter, "init", { clickmap: true, trackLinks: true, accurateTrackBounce: true, webvisor: true });
    const script = document.createElement("script");
    script.src = "https://mc.yandex.ru/metrika/tag.js";
    script.async = true;
    document.head.append(script);
  }

  function track(event, step = 0, operation = "") {
    if (!config || choice !== "yes") return;
    session ||= crypto.randomUUID();
    try {
      const saved = sessionStorage.getItem("prime-analytics-session");
      if (saved) session = saved;
      else sessionStorage.setItem("prime-analytics-session", session);
    } catch {}
    fetch("/api/events", {
      method: "POST", headers: { "content-type": "application/json" }, keepalive: true,
      body: JSON.stringify({ event, step, operation, session, cohort: window.primeExperiment?.cohort })
    }).catch(() => {});
    if (counter && window.ym) window.ym(counter, "reachGoal", "prime_" + event);
  }

  function preference(value) {
    const previous = choice;
    choice = value;
    try { localStorage.setItem(consentKey, value); } catch {}
    banner?.remove();
    banner = null;
    if (value === "yes") {
      enableMetrika();
      track("view");
    } else if (previous === "yes" && counter) {
      location.reload();
    }
  }

  function showPreferences() {
    if (!config || banner) return;
    banner = document.createElement("aside");
    banner.className = "analytics-consent";
    banner.setAttribute("aria-label", "Настройки аналитики");
    const text = document.createElement("p");
    text.textContent = counter
      ? "С вашего согласия Яндекс Метрика запишет взаимодействия с сайтом. Поля заявок скрыты из записи."
      : "Можно разрешить аналитику, чтобы мы видели, где подбор сложнее всего.";
    const accept = document.createElement("button");
    accept.textContent = "Разрешить аналитику";
    accept.className = "outline";
    accept.addEventListener("click", () => preference("yes"));
    const decline = document.createElement("button");
    decline.textContent = "Без аналитики";
    decline.className = "plain";
    decline.addEventListener("click", () => preference("no"));
    banner.append(text, accept, decline);
    document.body.append(banner);
  }

  window.primeTrack = track;
  if (config && choice === "yes") {
    enableMetrika();
    track("view");
  } else if (config && choice !== "no") {
    showPreferences();
  }
  document.querySelectorAll("[data-analytics-settings]").forEach(node => node.addEventListener("click", showPreferences));
}
