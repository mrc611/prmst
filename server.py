"""Small standard-library HTTP server for the Primstanki first-screen app."""

import json
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "4173"))
MISTRAL_API_KEY = os.environ.get("MISTRAL_API_KEY", "")
MISTRAL_MODEL = os.environ.get("MISTRAL_MODEL", "mistral-small-latest")
ENDPOINT = "https://api.mistral.ai/v1/chat/completions"
OPERATIONS = {
    "sheet": "Резка листового металла",
    "tube": "Резка трубы и профиля",
    "bend": "Гибка металла",
    "turn": "Токарная обработка",
    "mill": "Фрезерная обработка",
    "weld": "Сварка или лазерная очистка",
    "punch": "Координатная пробивка",
    "parts": "Расходные материалы и запчасти",
}
PUBLIC_FILES = {"index.html", "styles.css", "app.js", "dark.svg", "light.svg", "Vector.svg"}


def ai_select(task):
    choices = "\n".join(f"{key}: {value}" for key, value in OPERATIONS.items())
    prompt = (
        "Ты — помощник по первичному подбору металлообрабатывающего оборудования компании «Прайм Станки». "
        "Определи только подходящее направление из каталога, не выдумывай характеристики и модели.\n\n"
        f"Разрешённые направления (верни точный ключ):\n{choices}\n\n"
        "Правила:\n"
        "- Опирайся на описанную операцию и заготовку; материал сам по себе не определяет станок.\n"
        "- Если данных недостаточно или подходят несколько направлений, operationKey=null и задай один короткий уточняющий вопрос.\n"
        "- Если направление ясно, верни его ключ и задай один вопрос о недостающем параметре для следующего шага.\n"
        "- Не называй конкретную модель и не утверждай совместимость: в каталоге пока нет полного набора технических характеристик.\n"
        '- Верни строго JSON: {"operationKey":"sheet" или null,"confidence":0.0,"summary":"причина","clarifyingQuestion":"один вопрос"}.\n\n'
        f"Описание задачи клиента:\n{task}"
    )
    payload = {
        "model": MISTRAL_MODEL,
        "temperature": 0.1,
        "max_tokens": 220,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": "Возвращай только валидный JSON, без Markdown."},
            {"role": "user", "content": prompt},
        ],
    }
    request = Request(
        ENDPOINT,
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={
            "Authorization": f"Bearer {MISTRAL_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urlopen(request, timeout=25) as response:
        body = json.loads(response.read(1_000_000))
    content = body["choices"][0]["message"]["content"]
    result = json.loads(content)
    key = result.get("operationKey")
    confidence = result.get("confidence", 0)
    try:
        confidence = min(1.0, max(0.0, float(confidence)))
    except (TypeError, ValueError):
        confidence = 0.0
    return {
        "operationKey": key if key in OPERATIONS else None,
        "confidence": confidence,
        "summary": str(result.get("summary", ""))[:240],
        "clarifyingQuestion": str(result.get("clarifyingQuestion", ""))[:300],
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "PrimstankiHTTP/1.0"

    def send_json(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path != "/api/ai-select":
            self.send_json(404, {"error": "Маршрут не найден."})
            return
        if not MISTRAL_API_KEY:
            self.send_json(503, {"error": "ИИ пока не подключён на сервере."})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 1 or size > 5000:
                self.send_json(413, {"error": "Проверьте длину описания задачи."})
                return
            data = json.loads(self.rfile.read(size))
            task = data.get("task") if isinstance(data, dict) else None
            if not isinstance(task, str) or not task.strip():
                self.send_json(400, {"error": "Опишите задачу."})
                return
            if len(task) > 1200:
                self.send_json(413, {"error": "Сократите описание до 1200 символов."})
                return
            self.send_json(200, ai_select(task.strip()))
        except HTTPError:
            self.send_json(502, {"error": "Mistral не принял запрос. Проверьте ключ и повторите."})
        except (URLError, TimeoutError):
            self.send_json(502, {"error": "Mistral сейчас недоступен. Попробуйте ещё раз."})
        except (json.JSONDecodeError, KeyError, TypeError, ValueError):
            self.send_json(502, {"error": "Не удалось разобрать ответ Mistral."})

    def do_GET(self):
        self.serve_file()

    def do_HEAD(self):
        self.serve_file(head=True)

    def serve_file(self, head=False):
        path = unquote(urlsplit(self.path).path)
        relative = "index.html" if path == "/" else path.lstrip("/")
        if not (relative in PUBLIC_FILES or relative.startswith("assets/")):
            self.send_json(404, {"error": "Файл не найден."})
            return
        target = (ROOT / relative).resolve()
        if ROOT not in target.parents or not target.is_file():
            self.send_json(404, {"error": "Файл не найден."})
            return
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        long_cache = target.suffix.lower() in {".webp", ".png", ".jpg", ".jpeg", ".gif", ".woff2"}
        self.send_header("Cache-Control", "public, max-age=86400" if long_cache else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def log_message(self, fmt, *args):
        # Avoid writing user task text or credentials to logs.
        super().log_message(fmt, *args)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Primstanki listening on 0.0.0.0:{PORT}", flush=True)
    server.serve_forever()
