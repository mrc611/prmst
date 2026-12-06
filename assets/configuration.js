{
  const form = document.querySelector("#series-config");
  if (form) {
    const base = form.elements.package;
    const quote = form.querySelector("a");
    const destination = new URL(quote.href);
    const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
    const render = () => {
      const extras = Array.from(form.querySelectorAll('input[name="extra"]:checked'));
      const lines = [base.selectedOptions[0], ...extras];
      const amount = lines.reduce((sum, line) => sum + Number(line.dataset.price), 0);
      const lead = Math.max(...lines.map(line => Number(line.dataset.days)));
      form.querySelector("output").textContent = money.format(amount) + (lead ? " · ориентир по сроку: " + lead + " дн." : "");
      destination.searchParams.set("config", base.value);
      if (extras.length) destination.searchParams.set("extras", extras.map(item => item.value).join(","));
      else destination.searchParams.delete("extras");
      quote.href = destination.href;
    };
    form.addEventListener("change", render);
    render();
  }
}
