"""Small standard-library HTTP server for the Primstanki first-screen app."""

import json
import hmac
import mimetypes
import os
import re
import sqlite3
import subprocess
from contextlib import closing
from email import policy
from email.parser import BytesParser
from html import escape
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from urllib.parse import parse_qs, quote, unquote, urlsplit

from catalog_pages import PUBLISHED, SITE_ORIGIN, SELECTOR, catalog_redirect, evidence_data, heading, page, resolve_catalog_page, selector_metadata, selector_series, site_header, sitemap
from drawings import ENABLED as DRAWINGS_ENABLED, FILE_ID, MAX_BYTES, get_drawing, save_drawing
import drafts
from leads import ENABLED as LEADS_ENABLED, PRIVACY_URL, LeadError, build_lead, demo_slots, open_db, save_lead
from outbox import start_delivery
from passport_pdf import passport_pdf
from rate_limits import allowed, client_key
from storefront import resolve_storefront
from tasks import REFERENCE, authorized_task, denied_page, new_access, redeem, revoke_readers, task_page, task_path, update_checklist
import management
import pricing
import analytics

ROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "4173"))
HOST = os.environ.get("HOST", "0.0.0.0")
LOCAL_PREVIEW = os.environ.get("PRIME_PREVIEW_MODE") == "1"
if LOCAL_PREVIEW and (HOST != "127.0.0.1" or SITE_ORIGIN != f"http://127.0.0.1:{PORT}"):
    raise ValueError("The local preview must bind only to loopback")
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
AI_QUESTIONS = SELECTOR["ladders"]
PUBLIC_FILES = {"styles.css", "app.js", "dark.svg", "light.svg", "Vector.svg"}
SELECTOR_HTML = (ROOT / "index.html").read_text(encoding="utf-8").replace("<!-- site-header -->", site_header("selector"))
if LEADS_ENABLED:
    SELECTOR_HTML = SELECTOR_HTML.replace(
        "<!-- leads-metadata -->",
        f'<meta name="lead-privacy-url" content="{escape(PRIVACY_URL)}">',
    )
SELECTOR_HTML = analytics.inject(SELECTOR_HTML)
if analytics.ENABLED and PUBLISHED["startExperiment"]:
    experiment = json.dumps(PUBLISHED["startExperiment"], ensure_ascii=False).replace("<", r"\u003c")
    SELECTOR_HTML = SELECTOR_HTML.replace("<!-- start-experiment -->",
        f'<script type="application/json" id="start-experiment">{experiment}</script>')


def ai_select(task):
    choices = "\n".join(f"{key}: {value}" for key, value in OPERATIONS.items())
    codes = "\n".join(
        op + ": " + "; ".join(step["key"] + " (" + ", ".join(f"{key}={label}" for key, label in step["values"]) + ")"
                               for step in questions[:3])
        for op, questions in AI_QUESTIONS.items()
    )
    prompt = (
        "Ты — помощник по первичному подбору металлообрабатывающего оборудования компании «Прайм Станки». "
        "Определи только подходящее направление из каталога, не выдумывай характеристики и модели.\n\n"
        f"Разрешённые направления (верни точный ключ):\n{choices}\n\n"
        "Правила:\n"
        "- Опирайся на описанную операцию и заготовку; материал сам по себе не определяет станок.\n"
        "- Если данных недостаточно или подходят несколько направлений, operationKey=null и задай один короткий уточняющий вопрос.\n"
        "- Если направление ясно, верни его ключ и задай один вопрос о недостающем параметре для следующего шага.\n"
        "- Извлекай только явно описанные параметры. В answers верни объект из ключей и кодов ниже. "
        "Не заполняй значением по умолчанию и не угадывай формат листа по толщине. При неясном направлении верни answers={}.\n"
        "- Не называй конкретную модель и не утверждай совместимость: в каталоге пока нет полного набора технических характеристик.\n"
        '- Верни строго JSON: {"operationKey":"sheet" или null,"confidence":0.0,"summary":"причина","clarifyingQuestion":"один вопрос","answers":{"material":"stainless"}}.\n\n'
        f"Коды параметров для каждого направления:\n{codes}\n\n"
        f"Описание задачи клиента:\n{task}"
    )
    payload = {
        "model": MISTRAL_MODEL,
        "temperature": 0.1,
        "max_tokens": 320,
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
    key = key if isinstance(key, str) and key in OPERATIONS else None
    confidence = result.get("confidence", 0)
    try:
        confidence = min(1.0, max(0.0, float(confidence)))
    except (TypeError, ValueError):
        confidence = 0.0
    answers = []
    supplied = result.get("answers")
    if key and isinstance(supplied, dict):
        for step in AI_QUESTIONS[key][:3]:
            value = supplied.get(step["key"])
            if not isinstance(value, str) or value not in dict(step["values"]):
                break
            answers.append(value)
    return {
        "operationKey": key,
        "answers": answers,
        "confidence": confidence,
        "summary": str(result.get("summary", ""))[:240],
        "clarifyingQuestion": str(result.get("clarifyingQuestion", ""))[:300],
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "PrimstankiHTTP/1.0"

    def send_body(self, status, data, content_type, head=False, cache="no-cache", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def send_json(self, status, value, head=False):
        self.send_body(status, json.dumps(value, ensure_ascii=False).encode(),
                       "application/json; charset=utf-8", head, "no-store")

    def do_POST(self):
        if self.path.startswith("/admin/"):
            self.serve_admin(post=True)
            return
        if self.path.startswith("/task/"):
            self.serve_task(post=True)
            return
        if self.path == "/api/leads":
            self.accept_lead()
            return
        if self.path == "/api/events":
            self.accept_event()
            return
        if self.path == "/api/draft":
            self.handle_draft(post=True)
            return
        if self.path != "/api/ai-select":
            self.send_json(404, {"error": "Маршрут не найден."})
            return
        if not MISTRAL_API_KEY:
            self.send_json(503, {"error": "ИИ пока не подключён на сервере."})
            return
        if not self.allow_request("ai", 10, 60):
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

    def accept_lead(self):
        if not LEADS_ENABLED:
            self.send_json(503, {"error": "Приём заявок пока недоступен. Паспорт задачи можно скопировать."})
            return
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            self.send_json(403, {"error": "Откройте форму на сайте."})
            return
        if not self.allow_request("lead", 25, 300):
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(415, {"error": "Неверный формат заявки."})
            return
        self.connection.settimeout(10)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                self.send_json(413, {"error": "Размер заявки превышает допустимый."})
                return
            data = json.loads(self.rfile.read(size))
            request_id, payload = build_lead(data)
            reference = save_lead(request_id, payload)
            link = new_access(reference)
        except LeadError as error:
            self.send_json(422, {"error": str(error)})
            return
        except (ValueError, UnicodeError, RecursionError):
            self.send_json(400, {"error": "Не удалось прочитать данные заявки."})
            return
        except TimeoutError:
            self.send_json(408, {"error": "Соединение прервалось. Повторите отправку."})
            return
        except (sqlite3.Error, OSError):
            self.log_error("Could not save an incoming request")
            self.send_json(503, {"error": "Не удалось сохранить заявку. Повторите отправку позже."})
            return
        self.send_json(201, {"reference": reference, "taskUrl": link})

    def do_GET(self):
        self.serve_file()

    def do_HEAD(self):
        self.serve_file(head=True)

    def accept_event(self):
        if not analytics.ENABLED or self.headers.get("Sec-Fetch-Site") not in {None, "same-origin"}:
            self.send_body(204, b"", "application/json", cache="no-store")
            return
        if not self.allow_request("analytics", 120, 60):
            return
        try:
            self.connection.settimeout(4)
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 1000 or self.headers.get_content_type() != "application/json":
                raise ValueError()
            if not analytics.record_event(json.loads(self.rfile.read(size))):
                raise ValueError()
        except (ValueError, RecursionError):
            self.send_json(400, {"error": "Неизвестное событие."})
            return
        except (sqlite3.Error, OSError):
            self.send_json(503, {"error": "Событие не сохранено."})
            return
        self.send_body(204, b"", "application/json", cache="no-store")

    def serve_file(self, head=False):
        if self.path.startswith("/admin/"):
            self.serve_admin(head=head)
            return
        if self.path.startswith("/task/"):
            self.serve_task(head=head)
            return
        try:
            path = unquote(urlsplit(self.path).path)
        except ValueError:
            self.send_json(400, {"error": "Некорректный адрес."}, head)
            return
        if "\x00" in path:
            self.send_json(400, {"error": "Некорректный адрес."}, head)
            return
        if path.startswith(("/catalog", "/stock")):
            canonical_path = path.rstrip("/") + "/"
            redirect = catalog_redirect(canonical_path)
            if redirect:
                self.send_response(301)
                self.send_header("Location", redirect)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            html = resolve_catalog_page(canonical_path, urlsplit(self.path).query)
            if html is not None:
                if path != canonical_path:
                    self.send_response(308)
                    self.send_header("Location", canonical_path)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                else:
                    self.send_body(200, analytics.inject(html).encode(), "text/html; charset=utf-8", head)
                return
        if path == "/sitemap.xml":
            self.send_body(200, sitemap().encode(), "application/xml; charset=utf-8", head)
            return
        if path == "/robots.txt":
            robots = f"User-agent: *\nDisallow: /api/\nDisallow: /admin/\nSitemap: {SITE_ORIGIN}/sitemap.xml\n"
            self.send_body(200, robots.encode(), "text/plain; charset=utf-8", head)
            return
        if path == "/healthz":
            self.send_json(200, {"ok": True}, head)
            return
        if path == "/preview-info/" and LOCAL_PREVIEW:
            description = "Заявки и черновики сохраняются только на этом компьютере."
            html = page("Локальное превью", description, path, heading("Локальное превью", description)
                        + "<p>Для проверки используйте вымышленные контакты. Слоты, отмеченные как демонстрационные, не бронируют реальное время.</p>"
                        + '<p><a class="outline" href="/">Вернуться к подбору</a></p>')
            self.send_body(200, html.encode(), "text/html; charset=utf-8", head, "no-store",
                           {"X-Robots-Tag": "noindex, nofollow"})
            return
        if path == "/assets/series.js":
            data = "window.primeSeries = " + json.dumps(selector_series(), ensure_ascii=False) + ";\n"
            self.send_body(200, data.encode(), "text/javascript; charset=utf-8", head)
            return
        if path == "/assets/selector-data.js":
            data = "window.primeSelector = " + json.dumps(SELECTOR, ensure_ascii=False) + ";\n"
            self.send_body(200, data.encode(), "text/javascript; charset=utf-8", head)
            return
        if path == "/assets/evidence.js":
            data = "window.primeEvidence = " + json.dumps(evidence_data(), ensure_ascii=False) + ";\n"
            self.send_body(200, data.encode(), "text/javascript; charset=utf-8", head)
            return
        if path == "/api/demo-slots":
            self.send_json(200, {"slots": demo_slots() if LEADS_ENABLED else []}, head)
            return
        if path == "/api/draft":
            self.handle_draft(head=head)
            return
        storefront_path = path.rstrip("/") + "/"
        storefront = resolve_storefront(storefront_path, urlsplit(self.path).query)
        if storefront is not None:
            if path != storefront_path:
                self.send_body(308, b"", "text/html; charset=utf-8", head, headers={"Location": storefront_path})
            else:
                self.send_body(200, analytics.inject(storefront).encode(), "text/html; charset=utf-8", head)
            return
        if path in {"/", "/index.html", "/podbor", "/podbor/"} or path.startswith("/podbor/"):
            op = path.split("/")[2] if path.startswith("/podbor/") else ""
            if op and op not in OPERATIONS:
                self.send_json(404, {"error": "Направление не найдено."}, head)
                return
            metadata = selector_metadata(op, noindex=path != "/")
            html = SELECTOR_HTML.replace("<!-- selector-metadata -->", metadata)
            self.send_body(200, html.encode(), "text/html; charset=utf-8", head)
            return
        relative = path.lstrip("/")
        if not (relative in PUBLIC_FILES or relative.startswith("assets/")):
            self.send_json(404, {"error": "Файл не найден."}, head)
            return
        target = (ROOT / relative).resolve()
        allowed_root = ROOT / "assets" if relative.startswith("assets/") else ROOT
        if allowed_root not in target.parents or not target.is_file():
            self.send_json(404, {"error": "Файл не найден."}, head)
            return
        data = target.read_bytes()
        content_type = "text/javascript" if target.suffix == ".mjs" else (
            mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        )
        long_cache = target.suffix.lower() in {".webp", ".png", ".jpg", ".jpeg", ".gif", ".woff2"}
        self.send_body(200, data, content_type, head, "public, max-age=86400" if long_cache else "no-cache")

    def serve_task(self, head=False, post=False):
        headers = {"X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer"}
        html_type = "text/html; charset=utf-8"
        parts = urlsplit(self.path)
        route = re.fullmatch(rf"/task/({REFERENCE})/(passport\.pdf|share|revoke|checklist|files(?:/{FILE_ID})?)?", parts.path)
        if not route or not LEADS_ENABLED:
            self.send_body(404, denied_page().encode(), html_type, head, "no-store", headers)
            return
        reference, view = route.groups()
        cookie_name = "prime_task_" + reference
        try:
            query = parse_qs(parts.query, max_num_fields=12)
        except ValueError:
            self.send_body(400, denied_page().encode(), html_type, head, "no-store", headers)
            return
        access = query.get("access", [""])[0]
        if access and not post and not head and view is None:
            session = redeem(reference, access)
            if session:
                token, age = session
                secure = "; Secure" if SITE_ORIGIN.startswith("https://") else ""
                self.send_body(303, b"", html_type, cache="no-store", headers={
                    **headers, "Location": task_path(reference),
                    "Set-Cookie": f"{cookie_name}={token}; Max-Age={age}; Path={task_path(reference)}; HttpOnly; SameSite=Lax{secure}",
                })
                return
        try:
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            cookies = {}
        record = authorized_task(reference, cookies[cookie_name].value) if cookie_name in cookies else None
        if not record:
            self.send_body(404, denied_page().encode(), html_type, head, "no-store", headers)
            return
        role, payload, created, *_ = record
        operation = OPERATIONS.get(payload["operation"], "Подбор оборудования")
        if view == "passport.pdf" and not post:
            self.send_body(200, passport_pdf(reference, payload, operation, created), "application/pdf", head, "no-store", {
                **headers, "Content-Disposition": f'inline; filename="prime-task-{reference}.pdf"',
            })
        elif post and view in {"share", "revoke"} and role == "owner" and self.headers.get("Sec-Fetch-Site") in {None, "same-origin"}:
            shared = SITE_ORIGIN + new_access(reference, reader=True) if view == "share" else None
            if view == "revoke":
                revoke_readers(reference)
            html = task_page(reference, record, operation, shared_url=shared, revoked=view == "revoke")
            self.send_body(200, html.encode(), html_type, head, "no-store", headers)
        elif not post and view is None:
            self.send_body(200, task_page(reference, record, operation).encode(), html_type, head, "no-store", headers)
        elif role == "owner" and view == "files" and post and payload["action"] == "trial":
            self.upload_drawing(reference)
        elif role == "owner" and view == "checklist" and post and self.headers.get("Sec-Fetch-Site") in {None, "same-origin"}:
            try:
                self.connection.settimeout(4)
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 <= size <= 1000 or self.headers.get_content_type() != "application/x-www-form-urlencoded":
                    raise ValueError()
                data = parse_qs(self.rfile.read(size).decode(), max_num_fields=6)
                update_checklist(reference, data.get("item", []))
            except (ValueError, OSError):
                self.send_json(400, {"error": "Проверьте пункты списка."}, head)
                return
            self.send_body(303, b"", html_type, cache="no-store", headers={**headers, "Location": task_path(reference)})
        elif role == "owner" and view and view.startswith("files/") and not post:
            self.send_drawing(reference, view.split("/")[1], head, headers)
        else:
            self.send_body(404, denied_page().encode(), html_type, head, "no-store", headers)

    def upload_drawing(self, reference):
        if not DRAWINGS_ENABLED or self.headers.get("Sec-Fetch-Site") not in {None, "same-origin"}:
            self.send_json(403, {"error": "Загрузка недоступна."})
            return
        if not self.allow_request("drawing", 10, 300):
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BYTES or self.headers.get_content_type() != "application/octet-stream":
                raise ValueError("Загрузите файл до 16 МБ.")
            self.connection.settimeout(20)
            content = self.rfile.read(size)
            if len(content) != size:
                raise ValueError("Файл загрузился не полностью.")
            save_drawing(reference, unquote(self.headers.get("X-Upload-Filename", "")), content)
            self.send_json(201, {"saved": True})
        except ValueError as error:
            self.send_json(422, {"error": str(error)})
        except (OSError, sqlite3.Error, subprocess.TimeoutExpired):
            self.send_json(503, {"error": "Не удалось проверить и сохранить файл."})

    def handle_draft(self, head=False, post=False):
        if not LEADS_ENABLED or self.headers.get("Sec-Fetch-Site") not in {None, "same-origin"}:
            self.send_json(404, {"error": "Действие недоступно."}, head)
            return
        if not self.allow_request("draft", 90, 60, head):
            return
        try:
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            visitor = cookies[drafts.COOKIE].value if drafts.COOKIE in cookies else None
            if not post:
                self.send_json(200, {"route": drafts.load_draft(visitor)}, head)
                return
            self.connection.settimeout(4)
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 1000 or self.headers.get_content_type() != "application/json":
                raise ValueError()
            payload = json.loads(self.rfile.read(size))
            visitor = drafts.save_draft(visitor, payload.get("route") if isinstance(payload, dict) else None)
            secure = "; Secure" if SITE_ORIGIN.startswith("https://") else ""
            self.send_body(204, b"", "application/json", cache="no-store", headers={
                "Set-Cookie": f"{drafts.COOKIE}={visitor}; Max-Age={drafts.AGE}; Path=/api/draft; HttpOnly; SameSite=Lax{secure}",
            })
        except (CookieError, ValueError, RecursionError):
            self.send_json(422, {"error": "Не удалось прочитать состояние подбора."}, head)
        except (sqlite3.Error, OSError):
            self.send_json(503, {"error": "Подбор сохранён только в браузере."}, head)

    def send_drawing(self, reference, file_id, head, headers):
        file = get_drawing(reference, file_id)
        if not file:
            self.send_json(404, {"error": "Чертёж не найден."}, head)
            return
        filename, data = file
        self.send_body(200, data, "application/octet-stream", head, "no-store", {
            **headers, "Content-Disposition": "attachment; filename*=UTF-8''" + quote(filename, safe=""),
        })

    def allow_request(self, scope, limit, seconds, head=False):
        peer = client_key(self.client_address[0], self.headers.get("X-Forwarded-For"))
        if allowed(scope, peer, limit, seconds):
            return True
        self.send_json(429, {"error": "Слишком много запросов. Попробуйте позже."}, head)
        return False

    def serve_admin(self, head=False, post=False):
        headers = {"X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer"}
        html_type = "text/html; charset=utf-8"
        if not LEADS_ENABLED or not management.USERS_FILE:
            self.send_json(404, {"error": "Страница не найдена."}, head)
            return
        peer = client_key(self.client_address[0], self.headers.get("X-Forwarded-For"))
        if not allowed("admin-auth", peer, 150, 300):
            self.send_json(429, {"error": "Повторите вход позже."}, head)
            return
        user = management.authenticate(self.headers.get("Authorization", ""))
        if not user:
            self.send_body(401, b"", html_type, head, "no-store",
                           {**headers, "WWW-Authenticate": 'Basic realm="Prime Stanki Staff"'})
            return
        path = urlsplit(self.path).path
        task = re.fullmatch(rf"/admin/task/({REFERENCE})", path)
        file = re.fullmatch(rf"/admin/task/({REFERENCE})/files/({FILE_ID})", path)
        price = re.fullmatch(r"/admin/prices/([1-9][0-9]{0,15})(/file)?", path)
        if path == "/admin/crm" and user[1] not in management.CRM_ROLES or (
            path.startswith("/admin/prices") and user[1] not in management.PRICE_ROLES
        ):
            self.send_json(403, {"error": "Недостаточно прав."}, head)
            return
        if (task or file) and user[1] not in management.CRM_ROLES:
            self.send_json(404, {"error": "Страница не найдена."}, head)
            return
        if file and not post and user[1] in {"admin", "sales"}:
            self.send_drawing(file[1], file[2], head, headers)
            return
        html = None
        try:
            if post:
                if self.headers.get("Sec-Fetch-Site") not in {None, "same-origin"}:
                    raise PermissionError()
                if path == "/admin/prices/upload":
                    self.upload_price(user, headers)
                    return
                if self.headers.get_content_type() != "application/x-www-form-urlencoded":
                    raise ValueError("Неверный формат формы.")
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= management.MAX_FORM:
                    raise ValueError("Размер формы превышает допустимый.")
                self.connection.settimeout(10)
                data = parse_qs(self.rfile.read(size).decode(), keep_blank_values=True, max_num_fields=10)
                if not hmac.compare_digest(data.get("csrf", [""])[0], management.token(user)):
                    raise PermissionError()
                if task and management.update_task(user, task[1], data):
                    self.send_body(303, b"", html_type, cache="no-store", headers={**headers, "Location": path})
                    return
                if path == "/admin/content":
                    with management.CONTENT_LOCK:
                        html = management.content_form(user, *management.update_content(user, data))
                if price and not price[2] and management.price_action(user, int(price[1]), data):
                    self.send_body(303, b"", html_type, cache="no-store", headers={**headers, "Location": path})
                    return
                if path == "/admin/crm" and data.get("action", [""])[0] == "create":
                    try:
                        reference = management.create_lead(user, data)
                    except (PermissionError, ValueError):
                        self.send_body(303, b"", html_type, cache="no-store", headers={**headers, "Location": "/admin/crm"})
                        return
                    self.send_body(303, b"", html_type, cache="no-store", headers={**headers, "Location": f"/admin/task/{reference}"})
                    return
            elif path == "/admin/":
                html = management.inbox(user)
            elif path == "/admin/crm":
                query = parse_qs(urlsplit(self.path).query, max_num_fields=8)
                html = management.inbox(user, query.get("status", [""])[0], query.get("q", [""])[0])
            elif path == "/admin/content":
                html = management.content_form(user)
            elif path == "/admin/prices":
                query = parse_qs(urlsplit(self.path).query, max_num_fields=8)
                html = management.price_index(user, query.get("status", [""])[0], query.get("q", [""])[0])
            elif path == "/admin/refunds":
                query = parse_qs(urlsplit(self.path).query, max_num_fields=8)
                html = management.refunds(user, query.get("tab", ["open"])[0], query.get("q", [""])[0])
            elif price:
                if price[2]:
                    with closing(pricing.connect()) as db:
                        pricing.schema(db)
                        document = db.execute("SELECT filename,original FROM price_documents WHERE id=?", (int(price[1]),)).fetchone()
                    if document:
                        self.send_body(200, document["original"], "application/octet-stream", head, "no-store", {
                            **headers, "Content-Disposition": "attachment; filename*=UTF-8''" + quote(document["filename"], safe=""),
                        })
                        return
                else:
                    html = management.price_detail(user, int(price[1]))
            elif task:
                html = management.staff_task(user, task[1])
        except PermissionError:
            self.send_json(403, {"error": "Недостаточно прав."}, head)
            return
        except ValueError as error:
            self.send_json(422, {"error": str(error)}, head)
            return
        except (sqlite3.Error, OSError):
            self.send_json(503, {"error": "Рабочее место временно недоступно."}, head)
            return
        if html is None:
            self.send_json(404, {"error": "Страница не найдена."}, head)
            return
        self.send_body(200, html.encode(), html_type, head, "no-store", headers)

    def upload_price(self, user, headers):
        if not self.allow_request("price-upload", 16, 60):
            return
        content_type = self.headers.get("Content-Type", "")
        if self.headers.get_content_type() != "multipart/form-data" or len(content_type) > 256 or re.search(r"[\r\n]", content_type):
            raise ValueError("Выберите файл прайса.")
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= pricing.MAX_UPLOAD + 16 * 1024:
            raise ValueError("Лимит файла составляет 8 МБ.")
        self.connection.settimeout(15)
        body = self.rfile.read(size)
        if len(body) != size:
            raise ValueError("Файл передан не полностью.")
        try:
            form = BytesParser(policy=policy.default).parsebytes(b"Content-Type: " + content_type.encode("ascii") + b"\r\n\r\n" + body)
            if not form.is_multipart() or form.defects:
                raise ValueError("Не удалось прочитать форму загрузки.")
            fields = {}
            upload = None
            names = {"supplier", "effective", "kind", "currency", "ai", "csrf"}
            for part in form.iter_parts():
                name = part.get_param("name", header="Content-Disposition")
                data = part.get_payload(decode=True)
                if name == "file" and not upload and part.get_filename() and isinstance(data, bytes):
                    upload = part.get_filename(), data
                elif name in names and name not in fields and isinstance(data, bytes) and len(data) <= 1024:
                    fields[name] = data.decode("utf-8")
                else:
                    raise ValueError("Не удалось прочитать поля формы загрузки.")
        except (UnicodeError, RecursionError) as error:
            raise ValueError("Не удалось прочитать форму загрузки.") from error
        if not hmac.compare_digest(fields.get("csrf", "").encode(), management.token(user).encode()):
            raise PermissionError()
        if upload is None:
            raise ValueError("Выберите файл прайса.")
        document, added = pricing.store(*upload, fields, user[0])
        if added:
            pricing.analyze(document, pricing.targets(management.SERIES_BY_ID), user[0], use_ai=fields.get("ai") == "1")
        self.send_body(303, b"", "text/html; charset=utf-8", cache="no-store",
                       headers={**headers, "Location": f"/admin/prices/{document}"})

    def log_request(self, code="-", size="-"):
        self.log_message('"%s %s %s" %s %s', self.command, self.path.split("?", 1)[0], self.request_version, str(code), str(size))

    def log_message(self, fmt, *args):
        # Avoid writing user task text or credentials to logs.
        super().log_message(fmt, *args)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    if LEADS_ENABLED:
        start_delivery(open_db, SITE_ORIGIN)
    print(f"Primstanki listening on {HOST}:{PORT}", flush=True)
    server.serve_forever()
