"""Build storefront inventory from verified source tables and local clean photos."""
import hashlib
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
def read(path): return json.loads((ROOT / path).read_text())
def key(url):
    p = urlsplit(url)
    return p.path.rstrip("/") + ("?" + p.query if p.query else "")
def namekey(name):
    name = name.lower().replace(",", ".")
    name = re.sub(r"(\d+(?:\.\d+)?)\s*kw", lambda m: format(float(m[1])*1000, "g")+"w", name)
    return re.sub(r"[^a-zа-я0-9.]", "", name)
def clean(text):
    text = re.sub(r"maihong|майхонг", "Праймстанки", text, flags=re.I)
    return re.sub(r"\bML(?=[A-ZА-Я0-9])", "PS", text)
products = read("catalog-source/products.json")
models = read("catalog-source/models.json")
specs = read("data/specs.json")
source_map = {url: sid for sid, url in read("data/series-sources.json").items()}
raw = (ROOT / "assets/series.js").read_text()
series = json.loads(raw[raw.index("{"):].rstrip(";"))
series_map = {s["id"]: (op, s) for op, items in series.items() for s in items}
labels = {"sheet":"Лазерная резка листа","tube":"Лазерные труборезы","turn":"Токарные станки","mill":"Фрезерные станки","bend":"Гибочное оборудование","punch":"Пробивные прессы","weld":"Сварка и очистка","parts":"Комплектующие"}
public = ROOT / "site-client/public/store"
photo_map = {}
def photos(items):
    result=[]
    for item in items:
        source = ROOT / "catalog-source" / item["file"].replace("photos-original/", "photos-clean/")
        if not source.exists():
            source = source.with_suffix(".png")
        if not source.exists():
            raise ValueError(f"Clean photo missing: {item['file']}")
        stamp = hashlib.sha256(source.read_bytes()).hexdigest()[:16]
        dest = public / "catalog" / (stamp + source.suffix.lower())
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists(): shutil.copy2(source, dest)
        url = "/store/catalog/" + dest.name
        photo_map[url] = str(source.relative_to(ROOT))
        if url not in result: result.append(url)
    return result
inventory=[]
coverage=[]
for product in products:
    sid = source_map[product["url"]]
    op, s = series_map[sid]
    originals=[m for m in models if m["product_url"]==product["url"]]
    rows=list({(r["name"], r["url"]): r for g in specs.get(product["url"],[]) for r in g["models"]}.values())
    series_photos = photos(product["photos"])
    used=set()
    records=[]
    for i, original in enumerate(originals):
        candidates=[(j,r) for j,r in enumerate(rows) if key(r["url"])==key(original["url"])]
        if not candidates:
            candidates=[(j,r) for j,r in enumerate(rows) if namekey(r["name"])==namekey(original["name"])]
        if not candidates and original["name"].startswith("MLLWC "):
            watts=original["name"].split()[-1]
            candidates=[(j,r) for j,r in enumerate(rows) if "4v1-mllwc-"+watts in r["url"]]
        if len(candidates)!=1:
            raise ValueError(f"Ambiguous or missing model specifications: {original['name']}")
        j,r=candidates[0];used.add(j)
        records.append((original,r,i))
    for j,r in enumerate(rows):
        if j not in used: records.append((None,r,len(records)))
    if not records: records=[(None,{"name":"","url":"","values":{}},0)]
    for original,row,i in records:
        variants=s.get("variants",[])
        code=variants[i]["code"] if original and i<len(variants) else (sid if not originals and len(records)==1 else f"{sid}-{i+1}")
        name=clean(original["name"] if original else (row["name"] or s["name"]))
        model_photos=photos(original["photos"]) if original and original["photos"] else series_photos
        source=original["url"] if original else ("https://maihong.ru"+row["url"] if row["url"].startswith("/") else product["url"])
        values={clean(k):clean(v) for k,v in row["values"].items()}
        record={"id":code.lower(),"code":code,"name":name,"series":s["name"],"seriesId":sid,"category":op,"subcategory":s.get("category",""),"photos":model_photos,"sharedPhoto":not bool(original and original["photos"]),"specs":values,"source":source,"sourceName":row["name"],"price":None}
        inventory.append(record)
        coverage.append({"id":record["id"],"source":source,"specCount":len(values),"photos":len(model_photos)})
if len({x["id"] for x in inventory})!=len(inventory): raise ValueError("Duplicate model IDs")
output={"categories":[{"id":k,"name":v,"count":sum(x["category"]==k for x in inventory)} for k,v in labels.items()],"items":inventory}
(public / "catalog.json").write_text(json.dumps(output,ensure_ascii=False,separators=(",",":")))
(ROOT / "data/store-catalog-audit.json").write_text(json.dumps({"items":len(inventory),"specifications":sum(len(x["specs"]) for x in inventory),"photos":photo_map,"coverage":coverage},ensure_ascii=False,indent=2))
print(json.dumps({"items":len(inventory),"categories":output["categories"],"withoutSpecs":[x["name"] for x in inventory if not x["specs"]],"photos":len(photo_map)},ensure_ascii=False))
