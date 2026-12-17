#!/usr/bin/env python3
"""Start the local CRM against the persistent PostgreSQL database."""
import os
from pathlib import Path
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[1]
state = Path.home() / '.local/share/primestanki'
state.mkdir(parents=True, exist_ok=True)
binary = Path.home() / '.local/bin/primestanki-crm'
if subprocess.run(['lsof','-tiTCP:8081','-sTCP:LISTEN'],capture_output=True).stdout.strip():
    raise SystemExit('Port 8081 is already occupied; stop the existing CRM before restarting.')
env = os.environ.copy()
env.update(CRM_DATABASE_URL='postgres:///primestanki_crm',CRM_LOCAL_HTTP='1',CRM_HTTP_ADDR='127.0.0.1:8081',CRM_IMPORT_ENV=str(root/'.venv-import'))
token = Path.home()/'.config/primestanki/dadata.token'
if token.exists(): env['CRM_DADATA_TOKEN'] = token.read_text().strip()
with (state/'api.log').open('ab') as log:
    process = subprocess.Popen([str(binary)],cwd=root,env=env,stdout=log,stderr=log,start_new_session=True)
(state/'api.pid').write_text(str(process.pid))
for attempt in range(20):
    if process.poll() is not None: raise SystemExit('CRM failed to start; inspect '+str(state/'api.log'))
    try:
        with urlopen('http://127.0.0.1:8081/healthz',timeout=1) as response:
            if response.status==200:
                print('CRM http://127.0.0.1:8081/ · Store http://127.0.0.1:8081/store/')
                break
    except OSError: time.sleep(.25)
else: raise SystemExit('CRM did not become ready')
