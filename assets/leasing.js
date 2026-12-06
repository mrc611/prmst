{
  const form = document.querySelector("#lease-estimate");
  form?.addEventListener("submit", event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const principal = Number(data.price) * (1 - Number(data.advance) / 100);
    const months = Number(data.months);
    const rate = Number(data.rate) / 1200;
    const amount = rate ? principal * rate / (1 - (1 + rate) ** -months) : principal / months;
    form.querySelector("output").textContent = "Ориентир в месяц: " +
      new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(amount);
  });
  const part = document.querySelector("#part-estimate");
  part?.addEventListener("submit", event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(part));
    const cost = (Number(data.material) + Number(data.rate) * Number(data.minutes) / 60) / Number(data.quantity);
    part.querySelector("output").textContent = "На одну годную деталь: " +
      new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(cost);
  });
}
