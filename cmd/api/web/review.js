import { element, selectField } from "./ui.js";

export function reviewTables(panel, tables, button, invalidate, approve) {
  const selector = selectField("Лист или страница", Object.fromEntries(tables.map((t, i) => [i, t.name])));
  const viewport = element("div", undefined, "scroll");
  const controls = element("div", undefined, "toolbar");
  const source = element("details");
  const check = button("Проверить импорт", async () => {
    const rows = tables[selector.value].rows;
    if (rows.length < 2) throw new Error("Добавьте строку с данными");
    const csv = rows.map(row => row.map(v => '"' + v.replaceAll('"', '""') + '"').join(";")).join("\n");
    await approve(new Blob([csv], { type:"text/csv" }));
  }, null, "primary");
  panel.replaceChildren(element("h2","Проверка данных"),
    element("p","CRM сама распределит ячейки по компаниям и контактам. При необходимости нажмите на ячейку и исправьте значение. За один раз импортируется выбранный лист или страница."),
    selector, source, viewport, controls, check);
  let offset = 1;
  function render() {
    const { rows, raw } = tables[selector.value];
    source.hidden = !raw;
    source.replaceChildren(element("summary", "Извлечённый текст"), element("pre", raw));
    const grid = element("table");
    viewport.replaceChildren(grid);
    const addRow = (i) => {
      const row = element("tr");
      row.append(element("th",i || "Поле"));
      rows[i].forEach((value,j) => {
        const td = element(i ? "td" : "th");
        const input = element("input");
        input.setAttribute("aria-label", (i ? "Строка " + i : "Заголовок") + " · " + (j+1));
        input.value = value;
        input.oninput = () => { rows[i][j] = input.value; invalidate(); };
        td.append(input);
        if (!i) {
          const remove = button("Удалить столбец", () => {
            rows.forEach(cells => cells.splice(j, 1));
            invalidate();
            render();
          }, null, "plain");
          remove.disabled = rows[0].length <= 1;
          remove.setAttribute("aria-label", "Удалить столбец " + (j + 1));
          td.append(remove);
        }
        row.append(td);
      });
      const action = element("td");
      const actions=element("div",undefined,"import-cell-actions");
      actions.append(button(i ? "Убрать" : "Пропустить строку", () => {
        if (rows.length <= 1) return;
        rows.splice(i,1);
        if (offset >= rows.length) offset = Math.max(1,offset-10);
        invalidate();
        render();
      }, null, "plain"));
      action.append(actions);
      row.append(action);
      grid.append(row);
    };
    addRow(0);
    for (let i=offset; i<Math.min(offset+10,rows.length); i++) addRow(i);
    const prev = button("Назад", () => {offset-=10; render();});
    const next = button("Далее", () => {offset+=10; render();});
    prev.disabled = offset <= 1;
    next.disabled = offset+10 >= rows.length;
    controls.replaceChildren(prev, element("small",rows.length === 1 ? "Нет данных" :
      offset + "–" + Math.min(offset+9,rows.length-1) + " из " + (rows.length-1)), next,
      button("Столбец", () => {
        if (rows[0].length >= 250) throw new Error("Максимум 250 столбцов");
        rows.forEach(row=>row.push(""));
        invalidate(); render();
      },"plus"),button("Строка", () => {
        rows.push(rows[0].map(() => ""));
        offset = 1+10*Math.floor((rows.length-2)/10);
        invalidate(); render();
      }, "plus"));
  }
  selector.onchange = () => {offset=1; invalidate(); render();};
  render();
  panel.hidden = false;
}
