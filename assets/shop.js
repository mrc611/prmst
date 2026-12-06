{
  const inventory = JSON.parse(document.querySelector("#parts-data").textContent);
  const form = document.querySelector("#parts-checkout");
  const rows = document.querySelector("#parts-lines");
  const total = document.querySelector("#cart-total");
  const key = "prime-parts-order";
  const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
  let order = {};
  let lastData;
  let requestId;

  try {
    const stored = JSON.parse(localStorage.getItem(key)) || {};
    for (const [article, quantity] of Object.entries(stored)) {
      if (Object.hasOwn(inventory, article) && Number.isInteger(quantity) && quantity > 0) {
        order[article] = Math.min(500, quantity);
      }
    }
  } catch {
    // The cart can still be used during this page visit.
  }

  function render() {
    rows.replaceChildren();
    let subtotal = 0;
    let unknown = false;
    for (const [article, quantity] of Object.entries(order)) {
      const { name, priceFrom } = inventory[article];
      subtotal += (priceFrom || 0) * quantity;
      if (priceFrom == null) unknown = true;
      const row = document.createElement("div");
      row.className = "cart-row";
      const caption = document.createElement("span");
      caption.textContent = name;
      const count = document.createElement("input");
      count.type = "number";
      count.min = "1";
      count.max = "500";
      count.value = String(quantity);
      count.setAttribute("aria-label", "Количество: " + name);
      count.addEventListener("change", () => change(article, Number(count.value) || 1));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "plain";
      remove.textContent = "Убрать";
      remove.setAttribute("aria-label", "Убрать: " + name);
      remove.addEventListener("click", () => change(article, 0));
      row.append(caption, count, remove);
      rows.append(row);
    }
    form.hidden = Object.keys(order).length === 0;
    total.textContent = form.hidden ? "Корзина пуста." :
      subtotal ? "Ориентир от " + money.format(subtotal) + (unknown ? ". Часть позиций по запросу." : "") : "Цена по запросу.";
  }

  function change(article, quantity) {
    if (!Object.hasOwn(inventory, article)) return;
    if (quantity <= 0) delete order[article];
    else if (Object.hasOwn(order, article) || Object.keys(order).length < 25) order[article] = Math.min(500, Math.floor(quantity));
    try { localStorage.setItem(key, JSON.stringify(order)); } catch {}
    render();
  }

  document.querySelectorAll("[data-add-part]").forEach(button => button.addEventListener("click", () => {
    const article = button.dataset.addPart;
    change(article, (order[article] || 0) + 1);
    button.textContent = "В корзине: " + (order[article] || 0);
  }));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    const status = form.querySelector("[role=status]");
    button.disabled = true;
    window.primeTrack?.("shop_checkout", 0, "parts");
    const fields = new FormData(form);
    const data = {
      action: "order", operation: "parts", answers: [],
      name: String(fields.get("name")).trim(), contact: String(fields.get("contact")).trim(), consent: fields.has("consent"),
      order: Object.entries(order).map(([article, quantity]) => ({ article, quantity }))
    };
    const fingerprint = JSON.stringify(data);
    if (fingerprint !== lastData) {
      lastData = fingerprint;
      requestId = crypto.randomUUID();
    }
    status.textContent = "Отправляем запрос…";
    try {
      const response = await fetch("/api/leads", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...data, requestId }), signal: AbortSignal.timeout(15000)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      window.primeTrack?.("shop_sent", 0, "parts");
      order = {};
      try { localStorage.removeItem(key); } catch {}
      form.reset();
      render();
      const receipt = document.createElement("a");
      receipt.className = "outline";
      receipt.href = result.taskUrl;
      receipt.textContent = "Открыть заявку № " + result.reference;
      total.replaceChildren(receipt);
      document.querySelectorAll("[data-add-part]").forEach(item => { item.textContent = "В корзину"; });
      receipt.focus();
    } catch (error) {
      status.textContent = error.name === "TimeoutError" ? "Ответ задерживается. Повторите отправку." : error.message;
    } finally {
      button.disabled = false;
    }
  });
  render();
}
