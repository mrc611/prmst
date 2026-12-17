#!/usr/bin/env python3
"""Convert OREE USDZ (ASCII USDA) to an optimized USDZ (binary USDC layer + textures)."""
import sys, zipfile, os, subprocess, tempfile, shutil

if len(sys.argv) < 3:
    print("Usage: build-oree-model.py <original-usdz> <output-usdz>", file=sys.stderr)
    sys.exit(1)

src = sys.argv[1]
dst = sys.argv[2]

if not os.path.exists(src):
    print(f"source not found: {src}", file=sys.stderr)
    sys.exit(1)

work = tempfile.mkdtemp(prefix="oree-build-")
usd_src = os.path.join(work, "OREE_Layer.usda")
tex_dir = os.path.join(work, "textures")
os.makedirs(tex_dir, exist_ok=True)

with zipfile.ZipFile(src) as zf:
    for info in zf.infolist():
        if info.is_dir():
            continue
        base = os.path.basename(info.filename)
        if base.lower().endswith(('.usda', '.usdc', '.usd')):
            with zf.open(info) as fsrc, open(usd_src, 'wb') as fdst:
                fdst.write(fsrc.read())
        else:
            rel = info.filename.replace('\\', '/')
            target = os.path.join(work, rel)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with zf.open(info) as fsrc, open(target, 'wb') as fdst:
                fdst.write(fsrc.read())

usd_path = usd_src if os.path.exists(usd_src) else None
if not usd_path:
    print("no USD layer found in archive", file=sys.stderr)
    sys.exit(1)

usdc_path = os.path.join(work, "OREE_Laser.usdc")
subprocess.run(['usdcat', usd_path, '-o', usdc_path], check=True, capture_output=True)

os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as zf:
    zf.write(usdc_path, 'OREE_Laser.usdc')
    for root, _, files in os.walk(work):
        for fn in files:
            p = os.path.join(root, fn)
            rel = os.path.relpath(p, work)
            if rel in ('OREE_Laser.usdc', 'OREE_Layer.usda'):
                continue
            zf.write(p, rel)

shutil.rmtree(work)
print(f"Wrote {dst} ({os.path.getsize(dst)} bytes)")
