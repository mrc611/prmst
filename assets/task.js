{
  const repeat = document.querySelector("[data-repeat-order]");
  repeat?.addEventListener("click", () => {
    try { localStorage.setItem("prime-parts-order", repeat.dataset.repeatOrder); } catch {}
  });
  const form = document.querySelector("[data-drawing-upload]");
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const file = form.elements.drawing.files[0];
    if (!file || file.size > 16 * 1024 * 1024) {
      form.querySelector("[role=status]").textContent = "Выберите файл до 16 МБ.";
      return;
    }
    const submit = form.querySelector("button");
    const status = form.querySelector("[role=status]");
    submit.disabled = true;
    status.textContent = "Загружаем и проверяем файл…";
    try {
      const response = await fetch(form.dataset.drawingUpload, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "x-upload-filename": encodeURIComponent(file.name) },
        body: file
      });
      if (!response.ok) throw new Error((await response.json()).error);
      location.reload();
    } catch (error) {
      status.textContent = error.message || "Не удалось загрузить файл.";
      submit.disabled = false;
    }
  });
}
