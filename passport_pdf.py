"""Produce a one-page PDF passport with an embedded Cyrillic font."""

import json
import random
import re
import struct
import zlib
from pathlib import Path


ROOT = Path(__file__).resolve().parent / "data" / "pdf"
FONT = (ROOT / "Inter.ttf").read_bytes()
METRICS = json.loads((ROOT / "inter.json").read_text(encoding="utf-8"))
GLYPHS = {int(code): pair for code, pair in METRICS["glyphs"].items() if int(code) <= 65535}
UNITS = METRICS["units"]
ORANGE = "0.9804 0.4353 0.2196"
INK = "0.14 0.15 0.13"
MUTED = "0.31 0.31 0.27"


def clean(value):
    line = re.sub(r"\s+", " ", str(value).replace("₽", "руб.")).strip()
    return "".join(char if ord(char) in GLYPHS else "?" for char in line)


def width(value, size):
    return sum(GLYPHS[ord(char)][1] for char in value) * size / UNITS


def wrap(value, size, maximum):
    rows = []
    current = ""
    for word in clean(value).split():
        proposal = current + " " + word if current else word
        if current and width(proposal, size) > maximum:
            rows.append(current)
            current = word
        else:
            current = proposal
    if current:
        rows.append(current)
    return rows


def text_at(value, x, y, size, color=INK):
    encoded = clean(value).encode("utf-16-be").hex().upper()
    return f"BT {color} rg /F1 {size} Tf 1 0 0 1 {x} {y} Tm <{encoded}> Tj ET\n"


def compressed(value, extra=""):
    encoded = zlib.compress(value)
    return (f"<< /Length {len(encoded)} /Filter /FlateDecode {extra} >>\nstream\n".encode()
            + encoded + b"\nendstream")


def font_objects():
    cid_map = bytearray((max(GLYPHS) + 1) * 2)
    widths = []
    codes = sorted(GLYPHS)
    for code in codes:
        glyph, advance = GLYPHS[code]
        struct.pack_into(">H", cid_map, code * 2, glyph)
        widths.append(f"{code} [{round(advance * 1000 / UNITS)}]")
    mappings = []
    for index in range(0, len(codes), 80):
        batch = codes[index:index + 80]
        mappings.append(f"{len(batch)} beginbfchar\n" + "\n".join(f"<{code:04X}> <{code:04X}>" for code in batch) + "\nendbfchar")
    unicode_map = (
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n"
        "/CMapName /PrimeUnicode def\n/CMapType 2 def\n"
        "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
        + "\n".join(mappings) + "\nendcmap\nCMapName currentdict /CMap defineresource pop\nend end\n"
    )
    bbox = " ".join(str(round(value * 1000 / UNITS)) for value in METRICS["bbox"])
    ascent = round(METRICS["ascent"] * 1000 / UNITS)
    descent = round(METRICS["descent"] * 1000 / UNITS)
    return [
        b"<< /Type /Font /Subtype /Type0 /BaseFont /Inter /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 9 0 R >>",
        ("<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Inter "
         "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> "
         f"/FontDescriptor 7 0 R /DW 500 /W [{' '.join(widths)}] /CIDToGIDMap 10 0 R >>").encode(),
        (f"<< /Type /FontDescriptor /FontName /Inter /Flags 32 /FontBBox [{bbox}] /ItalicAngle 0 "
         f"/Ascent {ascent} /Descent {descent} /CapHeight 720 /StemV 80 /FontFile2 8 0 R >>").encode(),
        compressed(FONT, f"/Length1 {len(FONT)}"),
        compressed(unicode_map.encode()),
        compressed(cid_map),
    ]


FONT_OBJECTS = font_objects()


def footer_grain():
    noise = random.Random(465)
    return "q /Grain gs 0 0 595 151 re W n\n" + "".join(
        f"{color} g " + "".join(f"{noise.uniform(0, 595):.1f} {noise.uniform(0, 151):.1f} .64 .52 re\n" for _ in range(500)) + "f\n"
        for color in ("0.18", "0.95")
    ) + "Q\n"


FOOTER_GRAIN = footer_grain()


def passport_pdf(reference, payload, operation_title, created_at):
    lines = [
        "0.969 0.952 0.910 rg 0 0 595 842 re f\n",
        text_at("ПРАЙМ СТАНКИ", 44, 794, 11),
        text_at("ПАСПОРТ ПОДБОРА", 409, 794, 9, MUTED),
        "0.72 0.70 0.63 RG .55 w 44 780 m 551 780 l S\n",
        text_at("Паспорт задачи", 44, 735, 35),
        text_at(f"№ {reference.upper()}   ·   {created_at[:10]}", 44, 709, 10, MUTED),
        "0.72 0.70 0.63 RG 44 683 m 551 683 l S\n",
        text_at("ПАРАМЕТР", 44, 693, 9, MUTED), text_at("ЗНАЧЕНИЕ", 230, 693, 9, MUTED),
        "0.54 0.18 0.07 RG .55 w 44 35 507 79 re S 217 35 m 217 114 l S\n",
        text_at("НОМЕР ЗАДАЧИ", 56, 95, 9),
        text_at(reference.upper(), 56, 76, 11),
        text_at(created_at[:10], 56, 53, 10),
        text_at("Параметры зафиксированы", 232, 92, 15),
    ]
    y = 663
    rows = [("Направление", operation_title)]
    if payload.get("series"):
        rows.append(("Серия", payload["series"]["name"]))
    rows.extend((item["question"], item["label"]) for item in payload["passport"])
    price = payload.get("priceFrom")
    if price is not None:
        amount = f"{price:,.2f}".rstrip("0").rstrip(".").replace(",", " ").replace(".", ",")
        rows.append(("Ориентир цены", f"от {amount} руб."))
    if payload.get("configuration"):
        config = payload["configuration"]
        summary = ", ".join(config["names"])
        rows.append(("Комплектация", summary if len(summary) <= 165 else summary[:162] + "..."))
        rows.append(("Стоимость комплектации", f'{config["price"]:,.0f} руб.'.replace(",", " ")))
    wrapped_rows = [(wrap(title, 10, 156), wrap(value, 12, 315)) for title, value in rows]
    extra_lines = sum(max(len(label), len(value)) - 1 for label, value in wrapped_rows)
    row_height = min(32, max(21, (y - 166 - extra_lines * 14) // len(rows)))
    for label, value in wrapped_rows:
        for offset, line in enumerate(label):
            lines.append(text_at(line, 44, y - 14 * offset, 10, MUTED))
        for offset, line in enumerate(value):
            lines.append(text_at(line, 230, y - 14 * offset, 12))
        y -= row_height + 14 * (max(len(label), len(value)) - 1)
        lines.append(f"0.81 0.79 0.72 RG .40 w 44 {y + 13} m 551 {y + 13} l S\n")
    lines.append(f"0.81 0.79 0.72 RG .40 w 216 683 m 216 {y + 13} l S\n")
    accent_height = max(151, min(320, y - 45))
    lines[1:1] = [f"{ORANGE} rg 0 0 595 {accent_height} re f\n",
                  f"q 1 0 0 {accent_height / 151:.4f} 0 0 cm\n" + FOOTER_GRAIN + "Q\n"]
    if accent_height >= 245:
        lines += ["q 1.16 0 0 1.16 57 128 cm .57 .22 .07 RG .48 w\n"
                  "0 19 m 119 19 l 161 39 l 161 82 l 119 63 l 0 63 l h S\n"
                  "0 63 m 41 82 l 161 82 l S 119 19 m 119 63 l S\n"
                  "10 28 23 25 re 40 28 23 25 re 74 28 36 25 re S\n"
                  "9 19 m 9 10 l 22 10 l 22 19 l 95 19 m 95 10 l 110 10 l 110 19 l S\n"
                  "0 2 m 161 2 l 0 0 m 0 5 l 161 0 m 161 5 l S Q\n",
                  text_at("ПРАЙМ СТАНКИ", 232, 198, 17),
                  text_at("Подбор металлообрабатывающего оборудования", 232, 174, 10)]
    for offset, line in enumerate(wrap("Стоимость, наличие и состав поставки уточняются перед расчётом.", 10, 280)):
        lines.append(text_at(line, 232, 70 - 14 * offset, 10))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> /ExtGState << /Grain << /CA .08 /ca .08 >> >> >> /Contents 4 0 R >>",
        compressed("".join(lines).encode()),
        *FONT_OBJECTS,
    ]
    document = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(len(document))
        document.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(document)
    document.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        document.extend(f"{offset:010} 00000 n \n".encode())
    document.extend(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(document)
