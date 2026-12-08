"""HTTP smoke tests for PRIMESTANKI public and admin routes.

Run with:  python3 -m unittest tests.test_smoke -v
"""
import base64
import json
import os
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get("SMOKE_PORT", "4199"))
BASE = f"http://127.0.0.1:{PORT}"
ADMIN_USER = "admin"
ADMIN_PASS = "adminpass123456789012"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _make_staff_file(path):
    import hashlib, secrets
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", ADMIN_PASS.encode(), salt, 310000)
    data = {ADMIN_USER: {"role": "admin", "salt": salt.hex(), "digest": digest.hex()}}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)


class SmokeTests(unittest.TestCase):
    server = None
    staff_file = None
    db_file = None

    @classmethod
    def setUpClass(cls):
        cls.staff_file = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False).name
        cls.db_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False).name
        try:
            os.remove(cls.db_file)
        except OSError:
            pass
        _make_staff_file(cls.staff_file)
        env = dict(os.environ)
        env["PORT"] = str(PORT)
        env["STAFF_USERS_FILE"] = cls.staff_file
        env["LEADS_DB"] = cls.db_file
        env["LEADS_PRIVACY_URL"] = "/privacy"
        cls.server = subprocess.Popen(
            ["python3", "server.py"],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # wait for healthz
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"{BASE}/healthz", timeout=2) as r:
                    if r.status == 200:
                        return
            except Exception:
                pass
            time.sleep(0.3)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        if cls.server is not None:
            cls.server.terminate()
            try:
                cls.server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                cls.server.kill()
        for p in (cls.staff_file, cls.db_file):
            try:
                os.remove(p)
            except OSError:
                pass

    def _get(self, path, auth=False, expect=None):
        req = urllib.request.Request(f"{BASE}{path}")
        if auth:
            cred = base64.b64encode(f"{ADMIN_USER}:{ADMIN_PASS}".encode()).decode()
            req.add_header("Authorization", f"Basic {cred}")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                status = r.status
                body = r.read()
        except urllib.error.HTTPError as e:
            status = e.code
            body = e.read()
        if expect is not None:
            self.assertEqual(status, expect, f"{path}: expected {expect}, got {status}")
        return status, body

    def _assert_html(self, body, *needles):
        text = body.decode("utf-8", "replace").lower()
        self.assertIn("<!doctype", text, "not an html document")
        for needle in needles:
            self.assertIn(needle.lower(), text,
                          f"expected {needle!r} in response body")

    # --- public routes ---

    def test_healthz(self):
        status, body = self._get("/healthz")
        self.assertEqual(status, 200)
        self.assertIn(b"ok", body.lower())

    def test_home(self):
        status, body = self._get("/")
        self.assertEqual(status, 200)
        self._assert_html(body, "прайм", "подбор")

    def test_about(self):
        status, body = self._get("/about/")
        self.assertEqual(status, 200)
        self._assert_html(body, "прайм")

    def test_podbor(self):
        status, body = self._get("/podbor/")
        self.assertEqual(status, 200)
        self._assert_html(body, "подбор", "question")

    def test_service(self):
        status, body = self._get("/service/")
        self.assertEqual(status, 200)
        self._assert_html(body, "прайм")

    def test_leasing(self):
        status, body = self._get("/leasing/")
        self.assertEqual(status, 200)
        self._assert_html(body, "прайм")

    def test_blog(self):
        status, body = self._get("/blog/")
        self.assertEqual(status, 200)
        self._assert_html(body, "прайм")

    # --- admin routes require auth ---

    def test_admin_requires_auth(self):
        status, body = self._get("/admin/")
        self.assertEqual(status, 401)

    def test_admin_with_auth(self):
        status, body = self._get("/admin/", auth=True)
        self.assertEqual(status, 200)
        self._assert_html(body, "прайм", "crm")

    def test_admin_crm(self):
        status, body = self._get("/admin/crm", auth=True)
        self.assertEqual(status, 200)
        self._assert_html(body, "заявк")

    def test_admin_prices(self):
        status, body = self._get("/admin/prices", auth=True)
        self.assertEqual(status, 200)
        self._assert_html(body, "прайс")

    def test_admin_content(self):
        status, body = self._get("/admin/content", auth=True)
        self.assertEqual(status, 200)
        self._assert_html(body, "данные сайта")

    def test_admin_refunds(self):
        status, body = self._get("/admin/refunds", auth=True)
        self.assertEqual(status, 200)
        self._assert_html(body, "возврат")

    def test_admin_create_lead(self):
        import re
        cred = base64.b64encode(f"{ADMIN_USER}:{ADMIN_PASS}".encode()).decode()
        req = urllib.request.Request(f"{BASE}/admin/crm")
        req.add_header("Authorization", f"Basic {cred}")
        with urllib.request.urlopen(req, timeout=10) as r:
            html = r.read().decode("utf-8", "replace")
        m = re.search(r'name="csrf" value="([^"]+)"', html)
        self.assertIsNotNone(m, "csrf token not found")
        csrf = m.group(1)
        data = urllib.parse.urlencode({
            "csrf": csrf, "action": "create", "name": "Smoke Test Client",
            "contact": "+79991234567", "operation": "sheet", "grade": "C", "note": "smoke"
        }).encode()
        opener = urllib.request.build_opener(_NoRedirect)
        req = urllib.request.Request(f"{BASE}/admin/crm", data=data, method="POST")
        req.add_header("Authorization", f"Basic {cred}")
        req.add_header("Content-Type", "application/x-www-form-urlencoded")
        try:
            with opener.open(req, timeout=10) as r:
                self.assertEqual(r.status, 303)
                loc = r.headers.get("Location", "")
        except urllib.error.HTTPError as e:
            if e.code == 303:
                loc = e.headers.get("Location", "")
            else:
                self.fail(f"create lead failed: {e.code} {e.read()[:200]}")
        self.assertTrue(loc.startswith("/admin/task/"), f"unexpected redirect: {loc}")
        # created lead page should render
        req2 = urllib.request.Request(f"{BASE}{loc}")
        req2.add_header("Authorization", f"Basic {cred}")
        with urllib.request.urlopen(req2, timeout=10) as r:
            self.assertEqual(r.status, 200)
            page = r.read().decode("utf-8", "replace").lower()
            self.assertIn("smoke test client", page)


if __name__ == "__main__":
    unittest.main()
