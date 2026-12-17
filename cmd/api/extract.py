"""Isolated document reader. stdin is the file, stdout a JSON preview."""
import csv
import io
import json
import os
import re
import resource
import subprocess
import sys
import zipfile
from html.parser import HTMLParser
from defusedxml.ElementTree import fromstring

resource.setrlimit(resource.RLIMIT_CPU, (90, 95))
if sys.platform == "linux":
    resource.setrlimit(resource.RLIMIT_AS, (1200 << 20, 1200 << 20))
tables = []
aliases = {alias: key for key, names in json.loads(os.environ["CRM_ALIASES"]).items() for alias in names}
aliases.update({"телефон": "phone", "телефоны": "phone", "телефон компании": "companyPhone"})
limit = 0


class Invalid(Exception):
    pass


def cell(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).replace("\x00", "").strip()


def table(name, rows, raw=""):
    global limit
    rows = [[cell(v) for v in row] for row in rows if any(cell(v) for v in row)]
    if not rows:
        return
    width = max(map(len, rows))
    limit += width * len(rows)
    if len(rows) > 20001 or width > 250 or limit > 1000000 or len(tables) >= 80:
        raise Invalid("Слишком большая таблица. Разделите файл на части до 20 000 строк и 250 столбцов")
    for row in rows:
        row.extend([""] * (width - len(row)))
    # Vertical form with two columns, e.g. company details in Word.
    if width == 2 and len(rows) > 1 and all(r[0].lower().rstrip(":") in aliases for r in rows) and rows[0][1].lower() not in aliases:
        rows = [list(r) for r in zip(*rows)]
    tables.append(dict(name=name, rows=rows, raw=raw))


def records(name, items, raw=""):
    keys = list(dict.fromkeys(k for row in items for k in row))
    if not keys:
        return
    if len(keys) > 250 or len(keys) * len(items) > 1000000:
        raise Invalid("Слишком много полей")
    table(name, [keys] + [[row.get(k) for k in keys] for row in items], raw)


def text_table(name, text):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return
    for sep in ("\t", ";", "|", ","):
        if len(lines) > 1 and sep in lines[0] and sep in lines[1]:
            rows = list(csv.reader(io.StringIO(text), delimiter=sep, skipinitialspace=True))
            if len(rows[0]) > 1 and len(rows[0]) == len(rows[1]):
                table(name, rows, text)
                return
    spaced = [re.split(r"\s{2,}", line) for line in lines]
    if len(spaced) > 1 and len(spaced[0]) > 1 and len(spaced[0]) == len(spaced[1]) and ":" not in lines[0]:
        table(name, spaced, text)
        return
    fields = sorted(aliases, key=len, reverse=True)
    label = re.compile(r"^(" + "|".join(map(re.escape, fields)) + r")(?:\s*[:=–—]\s*|\s+)(.+)$", re.I)
    companies = []
    data = {}
    for line in lines:
        pair = label.match(line)
        if pair:
            key, value = pair[1], pair[2]
            if aliases[key.lower()] in ("company", "name") and key in data:
                companies.append(data)
                data = {}
            data[key] = (data[key] + "\n" if key in data else "") + value
        elif re.match(r"^(ООО|АО|ОАО|ПАО|ЗАО|ИП)\s", line, re.I):
            if "Компания" in data:
                companies.append(data)
                data = {}
            data["Компания"] = line
        else:
            email = re.search(r"[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+", line)
            phones = re.findall(r"(?:\+?7|8)[\s().-]*\d[\d\s().-]{8,16}\d(?:\s*(?:доб\.?|вн\.?|ext\.?|#)\s*\d+)?", line, re.I)
            fio = re.search(r"[А-ЯЁA-Z][а-яёa-z-]+\s+[А-ЯЁA-Z][а-яёa-z-]+(?:\s+[А-ЯЁA-Z][а-яёa-z-]+)?", line)
            if email:
                data["Email"] = (data.get("Email", "") + "\n" + email.group()).strip()
            if phones:
                data["Телефон"] = (data.get("Телефон", "") + "\n" + "\n".join(phones)).strip()
            if fio and "ФИО" not in data:
                data["ФИО"] = fio.group()
            residual = line
            if email: residual = residual.replace(email.group(), " ")
            for phone in phones: residual = residual.replace(phone, " ")
            if fio: residual = residual.replace(fio.group(), " ")
            residual = residual.strip(" ,;·—-\t")
            if residual:
                data["Комментарии"] = (data.get("Комментарии", "") + "\n" + residual).strip()
    if data:
        companies.append(data)
    if not any(aliases.get(k.lower()) in ("company", "name", "first", "last", "legalName") for item in companies for k in item):
        for item in companies:
            item.setdefault("Компания", "")
            item.setdefault("ФИО", "")
    records(name, companies, text)


class HTMLTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.inside = False

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.rows.append([])
        elif tag in ("td", "th") and self.rows:
            self.rows[-1].append("")
            self.inside = True

    def handle_data(self, data):
        if self.inside and self.rows and self.rows[-1]:
            self.rows[-1][-1] += data

    def handle_endtag(self, tag):
        if tag in ("td", "th", "tr"):
            self.inside = False
        if tag == "table":
            table("Таблица " + str(len(tables) + 1), self.rows)
            self.rows = []


def word(root):
    paragraphs = []
    for node in root.iter():
        kind = node.tag.split("}")[-1]
        if kind in ("tbl", "table"):
            rows = [[ "".join(c.itertext()) for c in r if c.tag.endswith(("}tc", "}table-cell"))]
                    for r in node if r.tag.endswith(("}tr", "}table-row"))]
            table("Таблица " + str(len(tables) + 1), rows)
        elif kind == "p":
            paragraphs.append("".join(node.itertext()))
    if not tables:
        text_table("Текст", "\n".join(paragraphs))


def ocr(image):
    import tesserocr
    from PIL import ImageOps
    if image.width * image.height > 32000000:
        raise Invalid("Уменьшите изображение до 32 мегапикселей")
    image = ImageOps.exif_transpose(image).convert("RGB")
    if max(image.size) < 1500:
        image = image.resize((image.width * 2, image.height * 2))
    with tesserocr.PyTessBaseAPI(path=sys.prefix, lang="rus+eng", psm=tesserocr.PSM.SINGLE_BLOCK) as engine:
        engine.SetVariable("preserve_interword_spaces", "1")
        engine.SetImage(image)
        return engine.GetUTF8Text()


def pdf(data):
    import pdfplumber
    import pypdfium2 as pdfium
    with pdfplumber.open(io.BytesIO(data)) as book, pdfium.PdfDocument(data) as renderer:
        if len(renderer) > 40:
            raise Invalid("Разделите PDF на части до 40 страниц")
        for i, page in enumerate(book.pages):
            name = "Страница " + str(i+1)
            grids = [t for t in page.extract_tables() if len(t) >= 2]
            if grids:
                for j, rows in enumerate(grids):
                    table(name + " · " + str(j+1), rows)
                continue
            text = page.extract_text(layout=True).strip()
            if len(text) < 5:
                rendered = renderer[i]
                scale = min(3, 4000 / max(rendered.get_size()))
                text = ocr(rendered.render(scale=scale).to_pil())
            table_count = len(tables)
            text_table(name, text)
            if table_count == len(tables):
                raise Invalid(name + " не распознана. Удалите пустые страницы или загрузите более чёткий скан")


def read(data, ext):
    if data.startswith(b"%PDF"):
        pdf(data)
        return
    if zipfile.is_zipfile(io.BytesIO(data)):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if len(z.infolist()) > 5000 or sum(f.file_size for f in z.infolist()) > 64000000:
                raise Invalid("Слишком большой документ после распаковки")
            if "word/document.xml" in z.namelist():
                word(fromstring(z.read("word/document.xml")))
                return
            if "content.xml" in z.namelist() and "mimetype" in z.namelist() and b"opendocument.text" in z.read("mimetype"):
                word(fromstring(z.read("content.xml")))
                return
            ext = "xlsx"
    if data.startswith(b"\xd0\xcf\x11\xe0") and (ext == "doc" or "WordDocument".encode("utf-16le") in data):
        cmd = ["/usr/bin/textutil", "-format", "doc", "-convert", "txt", "-stdin", "-stdout", "-noload"] if sys.platform == "darwin" else ["antiword", "-"]
        result = subprocess.run(cmd, input=data, capture_output=True, timeout=15, check=True)
        text_table("Word", result.stdout.decode("utf-8-sig"))
    elif data.startswith(b"\xd0\xcf\x11\xe0") or ext == "xlsx":
        from python_calamine import CalamineWorkbook
        book = CalamineWorkbook.from_filelike(io.BytesIO(data))
        for index, name in enumerate(book.sheet_names):
            sheet = book.get_sheet_by_index(index)
            if sheet.height > 20001 or sheet.width > 250 or sheet.width * sheet.height > 1000000:
                raise Invalid("Слишком большой лист. Удалите лишние строки и столбцы")
            table(name, sheet.to_python())
    elif data.startswith(b"{\\rtf"):
        from striprtf.striprtf import rtf_to_text
        text_table("RTF", rtf_to_text(data.decode("latin1")))
    elif ext in ("json", "txt", "tsv", "htm", "html", "xml", "md", "log", "xls", "psv") or (b"\x00" not in data and not re.search(rb"[\x01-\x08\x0e-\x1f]", data[:4096])):
        if data.startswith((b"\xff\xfe",b"\xfe\xff")):
            text = data.decode("utf-16")
        else:
            try:
                text = data.decode("utf-8-sig")
            except UnicodeError:
                text = data.decode("cp1251")
        if text.lstrip().startswith(("[", "{")):
            obj = json.loads(text)
            records("JSON", obj if isinstance(obj, list) else [obj])
        elif "<table" in text.lower():
            HTMLTable().feed(text)
        elif ext == "xml":
            root = fromstring(data)
            records("XML", [{**r.attrib, **{c.tag.split("}")[-1]: c.text for c in r}} for r in root])
        else:
            text_table("Текст", text)
    else:
        import pillow_heif
        from PIL import Image, ImageSequence
        pillow_heif.register_heif_opener()
        Image.MAX_IMAGE_PIXELS = 32000000
        with Image.open(io.BytesIO(data)) as image:
            if image.n_frames > 40:
                raise Invalid("Загрузите до 40 страниц")
            for i, frame in enumerate(ImageSequence.Iterator(image)):
                text_table("Изображение " + str(i+1), ocr(frame))


try:
    read(sys.stdin.buffer.read(), sys.argv[1])
    if not tables:
        raise Invalid("Текст и таблицы не найдены. Проверьте качество исходника")
    result = json.dumps({"tables": tables}, ensure_ascii=False)
    if len(result.encode()) > 24 << 20:
        raise Invalid("Слишком много данных. Разделите документ на части")
    print(result)
except Invalid as exc:
    print(json.dumps({"error": str(exc)}))
except Exception:
    print(json.dumps({"error": "Формат не распознан или файл защищён. Попробуйте сохранить таблицу в XLSX или CSV, а документ в PDF"}))

