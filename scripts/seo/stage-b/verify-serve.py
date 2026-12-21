#!/usr/bin/env python3
"""Exercise the flag and crawler separation on the loopback Stage B fixture."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("snapshots", type=Path)
    args = parser.parse_args()
    origin = args.origin.rstrip("/")
    parsed = urlsplit(origin)
    if parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or parsed.path or parsed.query or parsed.fragment or not parsed.port:
        raise ValueError("This test can only toggle an isolated loopback fixture")
    root = args.snapshots.resolve(strict=True)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    marker = root / "enabled"
    ownership = 'verified isolated SEO fixture\n'

    def get(path, ua, method="GET"):
        req = Request(origin + path, headers={"User-Agent": ua}, method=method)
        return build_opener(ProxyHandler({})).open(req, timeout=15)

    def body(path, ua):
        with get(path,ua) as response:
            return response.headers, response.read()

    def sha(data):
        return hashlib.sha256(data).hexdigest()

    model = "/catalog/mill/ps-001-01"
    if marker.exists() or marker.is_symlink():
        raise ValueError("The fixture flag must start off")
    assert sha(body(model,"Googlebot")[1]) == manifest["spaSHA256"]
    with marker.open("x", encoding="utf-8") as flag:
        flag.write(ownership)
    try:
        samples = ("/", "/catalog", "/catalog/mill", model, "/legal/offer", "/about")
        for path in samples:
            headers, normal = body(path,"Mozilla/5.0 Chrome/158")
            assert headers["Vary"] == "User-Agent" and sha(normal) == manifest["spaSHA256"], path
            for ua in ("Googlebot/2.1", "YandexBot/3.0", "TelegramBot (like TwitterBot)"):
                headers, html = body(path,ua)
                assert sha(html) == manifest["routes"][path]["sha256"], (path,ua)
                assert headers["Vary"] == "User-Agent" and headers["Cache-Control"] == "private, no-cache", (path,ua)
        def head(pair):
            path,item=pair
            with get(path,"Googlebot","HEAD") as response:
                assert response.status == 200 and response.headers['ETag'] == '"'+item['sha256']+'"', path
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(head,manifest["routes"].items()))
        headers, account = body("/store/account","Googlebot")
        assert json.loads(account)["authenticated"] is False and headers.get("Vary") is None
        assert sha(body("/catalog?q=PS-001","Googlebot")[1]) == manifest["spaSHA256"]
    finally:
        if marker.is_file() and not marker.is_symlink() and marker.read_text(encoding="utf-8") == ownership:
            marker.unlink()
    assert sha(body(model,"Googlebot")[1]) == manifest["spaSHA256"]
    print(json.dumps({"bot_head_routes":len(manifest["routes"]),"three_bots_html_samples":len(samples),"human_html_byte_identical":True,"flag_hot_off_verified":True,"private_routes_excluded":True}))


if __name__ == "__main__":
    main()
