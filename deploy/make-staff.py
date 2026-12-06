#!/usr/bin/env python3
"""Print one staff password record without putting a password on the command line."""

import getpass
import hashlib
import json
import secrets
import sys


roles = {"admin", "content", "product", "sales"}
if len(sys.argv) != 2 or sys.argv[1] not in roles:
    raise SystemExit("Usage: python3 deploy/make-staff.py admin|content|product|sales")
password = getpass.getpass("Пароль (от 16 символов): ")
if len(password) < 16 or password != getpass.getpass("Повторите пароль: "):
    raise SystemExit("Пароли не совпадают или пароль слишком короткий.")
salt = secrets.token_bytes(16)
digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310000)
print(json.dumps({"role": sys.argv[1], "salt": salt.hex(), "digest": digest.hex()}, indent=2))
