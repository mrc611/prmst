"""Bounded text and table extraction for supplier price documents."""

import csv
import io
import re
import subprocess
from pathlib import PurePosixPath
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile


EXTENSIONS = {".csv", ".tsv", ".xlsx", ".docx", ".pdf", ".txt"}
MAX_UPLOAD = 8 * 1024 * 1024
MAX_TEXT = 2 * 1024 * 1024
MAX_ROWS = 12000
MAX_COLUMNS = 64


def xml_part(book, name):
    info = book.getinfo(name)
    if info.file_size > MAX_TEXT:
        raise ValueError("Слишком большой раздел документа.")
    raw = book.read(info)
    if b"\x00" in raw or re.search(rb"<!\s*(DOCTYPE|ENTITY)", raw, re.IGNORECASE):
        raise ValueError("Не поддерживается этот формат XML.")
    return ET.fromstring(raw)


def excel_rows(book):
    names = set(book.namelist())
    strings = []
    if "xl/sharedStrings.xml" in names:
        strings = ["".join(node.itertext()).strip() for node in xml_part(book, "xl/sharedStrings.xml").findall("{*}si")]
    sheets = sorted(name for name in names if re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml", name))
    if not sheets or len(sheets) > 24 or sum(book.getinfo(name).file_size for name in sheets) > MAX_TEXT * 2:
        raise ValueError("В книге нет листов или превышен лимит их размера.")
    for sheet in sheets:
        yield []
        for row in xml_part(book, sheet).findall(".//{*}sheetData/{*}row"):
            cells = {}
            for cell in row.findall("{*}c"):
                reference = re.match(r"^([A-Z]+)[0-9]+$", cell.get("r", ""))
                if not reference:
                    continue
                index = 0
                for letter in reference[1]:
                    index = index * 26 + ord(letter) - 64
                if index > MAX_COLUMNS:
                    raise ValueError("В таблице поддерживается до 64 столбцов.")
                value = cell.findtext("{*}v", "")
                kind = cell.get("t", "")
                if cell.find("{*}f") is not None or kind in {"b", "e"}:
                    value = ""
                elif kind == "s":
                    value = strings[int(value)] if value.isdecimal() and int(value) < len(strings) else ""
                elif kind == "inlineStr":
                    value = "".join(t.text or "" for t in cell.findall(".//{*}t"))
                cells[index] = value
            yield [cells.get(index, "") for index in range(1, max(cells, default=0) + 1)]


def word_rows(book):
    def content(element):
        return " ".join(node.text or "" for node in element.findall(".//{*}t"))

    body = xml_part(book, "word/document.xml").find("{*}body")
    for element in body if body is not None else ():
        if element.tag.endswith("}tbl"):
            yield []
            for row in element.findall("{*}tr"):
                yield [content(cell) for cell in row.findall("{*}tc")]
        elif element.tag.endswith("}p"):
            yield [content(element)]


def text_rows(raw, extension):
    if extension == ".pdf":
        if not raw.startswith(b"%PDF-"):
            raise ValueError("Файл не является PDF.")
        try:
            process = subprocess.run(["pdftotext", "-f", "1", "-l", "61", "-layout", "-", "-"],
                                     input=raw, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=12)
        except FileNotFoundError as error:
            raise ValueError("Для PDF серверу нужен Poppler (pdftotext).") from error
        except subprocess.TimeoutExpired as error:
            raise ValueError("Извлечение текста из PDF заняло слишком много времени.") from error
        if process.returncode or process.stdout.count(b"\x0c") >= 61:
            raise ValueError("PDF не читается или содержит больше 60 страниц.")
        raw = process.stdout
    if len(raw) > MAX_TEXT:
        raise ValueError("Слишком много текста в документе.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1251")
    if "\x00" in text:
        raise ValueError("Проверьте кодировку документа.")
    if extension in {".csv", ".tsv"}:
        if extension == ".tsv":
            delimiter = "\t"
        else:
            try:
                delimiter = csv.Sniffer().sniff(text[:4096], delimiters=";,\t").delimiter
            except csv.Error:
                first = text.partition("\n")[0]
                delimiter = max(";,\t", key=first.count)
        yield from csv.reader(io.StringIO(text), delimiter=delimiter, strict=True)
    else:
        for line in text.splitlines():
            yield re.split(r"\t| {2,}", line.strip()) if extension == ".pdf" else [line]


def extract_rows(filename, raw):
    extension = PurePosixPath(filename).suffix.casefold()
    try:
        if extension in {".xlsx", ".docx"}:
            with ZipFile(io.BytesIO(raw)) as archive:
                if len(archive.infolist()) > 1000:
                    raise ValueError("В документе слишком много частей.")
                return collect(excel_rows(archive) if extension == ".xlsx" else word_rows(archive))
        return collect(text_rows(raw, extension))
    except (BadZipFile, ET.ParseError, KeyError, UnicodeError, csv.Error, RuntimeError) as error:
        raise ValueError("Не удалось прочитать структуру документа.") from error


def collect(rows):
    result = []
    for index, row in enumerate(rows, 1):
        if len(row) > MAX_COLUMNS or index > MAX_ROWS:
            raise ValueError("Документ превышает лимит в 12 000 строк или 64 столбца.")
        values = [cell.replace("\u00a0", " ").replace("\u202f", " ").strip() for cell in row]
        result.append(values)
    if not any(any(row) for row in result):
        raise ValueError("В документе нет читаемого текста. Для сканов нужна версия с текстовым слоем.")
    return result
