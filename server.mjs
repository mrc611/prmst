import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 4173);
const apiKey = process.env.MISTRAL_API_KEY;
const endpoint = "https://api.mistral.ai/v1/chat/completions";
const allowedOperations = {
  sheet: "Резка листового металла",
  tube: "Резка трубы и профиля",
  bend: "Гибка металла",
  turn: "Токарная обработка",
  mill: "Фрезерная обработка",
  weld: "Сварка или лазерная очистка",
  punch: "Координатная пробивка",
  parts: "Расходные материалы и запчасти"
};
const mimeTypes = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".json": "application/json; charset=utf-8"
};

function send(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(JSON.stringify(body));
}

async function selectWithMistral(task) {
  const prompt = `Ты — помощник по первичному подбору металлообрабатывающего оборудования компании «Прайм Станки». Определи только подходящее направление из каталога, не выдумывай характеристики и модели.\n\nРазрешённые направления (верни точный ключ):\n${Object.entries(allowedOperations).map(([key, title]) => `${key}: ${title}`).join("\n")}\n\nПравила:\n- Опирайся на описанную операцию и заготовку; материал сам по себе не определяет станок.\n- Если данных недостаточно или подходят несколько направлений, operationKey=null и задай один короткий уточняющий вопрос по самой важной неопределённости.\n- Если направление ясно, верни его ключ и задай один вопрос о недостающем параметре для следующего шага (например, материал, габарит, толщина, точность или объём).\n- Не называй конкретную модель и не утверждай совместимость: в каталоге пока нет полного набора технических характеристик.\n- Ответь строго JSON-объектом вида {"operationKey":"sheet" или null,"confidence":0.0,"summary":"короткая причина по-русски","clarifyingQuestion":"один вопрос по-русски"}. confidence — число от 0 до 1.\n\nОписание задачи клиента:\n${task}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.MISTRAL_MODEL || "mistral-small-latest",
        temperature: 0.1,
        max_tokens: 220,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Возвращай только валидный JSON, без Markdown." },
          { role: "user", content: prompt }
        ]
      }),
      signal: controller.signal
    });
    if (!upstream.ok) {
      const error = new Error("Mistral request failed");
      error.status = upstream.status;
      throw error;
    }
    const result = await upstream.json();
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("Invalid Mistral response");
    const parsed = JSON.parse(content);
    const operationKey = Object.hasOwn(allowedOperations, parsed.operationKey) ? parsed.operationKey : null;
    const confidence = Number(parsed.confidence);
    return {
      operationKey,
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0,
      summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 240) : "",
      clarifyingQuestion: typeof parsed.clarifyingQuestion === "string" ? parsed.clarifyingQuestion.slice(0, 300) : ""
    };
  } finally {
    clearTimeout(timeout);
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (request.method === "POST" && url.pathname === "/api/ai-select") {
    if (!apiKey) return send(response, 503, { error: "ИИ пока не подключён. Добавьте MISTRAL_API_KEY в окружение сервера." });
    let raw = "";
    for await (const chunk of request) {
      raw += chunk;
      if (raw.length > 5000) return send(response, 413, { error: "Описание слишком длинное." });
    }
    let task;
    try { task = JSON.parse(raw).task; } catch { return send(response, 400, { error: "Не удалось прочитать описание задачи." }); }
    if (typeof task !== "string" || !task.trim()) return send(response, 400, { error: "Опишите задачу." });
    if (task.length > 1200) return send(response, 413, { error: "Сократите описание до 1200 символов." });
    try {
      return send(response, 200, await selectWithMistral(task.trim()));
    } catch (error) {
      const status = error.name === "AbortError" ? 504 : 502;
      return send(response, status, {
        error: status === 504 ? "ИИ не ответил вовремя. Попробуйте ещё раз." : "Не удалось получить ответ от Mistral. Попробуйте ещё раз."
      });
    }
  }

  if (request.method !== "GET" && request.method !== "HEAD") return send(response, 405, { error: "Метод не поддерживается." });
  const requested = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const publicRoots = new Set(["/index.html", "/styles.css", "/app.js", "/dark.svg", "/light.svg", "/Vector.svg"]);
  if (!publicRoots.has(requested) && !requested.startsWith("/assets/")) return send(response, 404, { error: "Файл не найден." });
  const file = resolve(root, `.${requested}`);
  if (file !== root && !file.startsWith(root + sep)) return send(response, 403, { error: "Доступ запрещён." });
  try {
    const data = await readFile(file);
    response.writeHead(200, {
      "content-type": mimeTypes[extname(file)] || "application/octet-stream",
      "x-content-type-options": "nosniff",
      "cache-control": extname(file) === ".html" ? "no-cache" : "public, max-age=3600"
    });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch {
    send(response, 404, { error: "Файл не найден." });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Прайм Станки: http://127.0.0.1:${port}`);
  if (!apiKey) console.log("Mistral не подключён: задайте MISTRAL_API_KEY в окружении.");
});
