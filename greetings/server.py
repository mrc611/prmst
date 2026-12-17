"""Christmas offers issued from the authenticated PrimeStanki CRM."""
import html
import json
import os
import re
import secrets
import sqlite3
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
DATABASE = os.getenv('GIFT_DATABASE', '/var/lib/primestanki-greetings/gifts.sqlite3')
CRM = os.getenv('CRM_INTERNAL', 'http://192.168.0.10:8082')
CATEGORIES = ['Лазерная резка листа', 'Лазерные труборезы', 'Токарные станки',
              'Фрезерные станки', 'Гибочное оборудование', 'Пробивные прессы', 'Сварка и очистка']
PERSONAL = re.compile(r'/2027/g/([A-Za-z0-9_-]{24})(/choose)?')
TEMPLATE = (ROOT / 'gift.html').read_text()


def connect():
    db = sqlite3.connect(DATABASE, timeout=8)
    db.row_factory = sqlite3.Row
    return db


def receipt(row):
    cards = json.loads(row['cards'])
    choice = row['choice']
    return {'token':row['token'], 'name':row['name'],
            'selected':None if choice is None else cards[choice], 'choice':choice}


class Handler(BaseHTTPRequestHandler):
    def log_request(self, *args):
        pass  # Personal links are bearer tokens.

    def send(self, body, status=200, mime='application/json; charset=utf-8'):
        raw = body.encode() if isinstance(body, str) else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'private, no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(raw)

    def manager(self):
        req = Request(CRM+'/api/me', headers={'Cookie':self.headers.get('Cookie','')})
        try:
            with urlopen(req, timeout=4) as res:
                user = json.load(res)
        except HTTPError as err:
            self.send({'error':'Войдите в CRM'}, err.code)
            return
        except (URLError, TimeoutError):
            self.send({'error':'CRM временно недоступна'},503)
            return
        if user['mustChangePassword'] or user['role'] not in ('manager','admin','superuser'):
            self.send({'error':'Проверьте доступ к CRM'},403)
            return
        return user['id']

    def do_GET(self):
        if self.path == '/greetings':
            return self.send((ROOT/'manager.html').read_text(), mime='text/html; charset=utf-8')
        if self.path == '/greetings/list':
            owner = self.manager()
            if owner is None:
                return
            with closing(connect()) as db:
                rows = db.execute('SELECT * FROM gifts WHERE owner=? ORDER BY rowid DESC', (owner,))
                return self.send({'categories':CATEGORIES,'gifts':[receipt(row) for row in rows]})
        match = PERSONAL.fullmatch(self.path)
        if not match or match[2]:
            return self.send({'error':'Открытка не найдена'},404)
        with closing(connect()) as db:
            row = db.execute('SELECT * FROM gifts WHERE token=?',(match[1],)).fetchone()
        if not row:
            return self.send({'error':'Открытка не найдена'},404)
        cards = json.loads(row['cards'])
        rendered = []
        for i, card in enumerate(cards):
            selected = row['choice'] == i
            state = ' disabled' if row['choice'] is not None else ''
            code = card['code'] if selected else ''
            rendered.append(f'<button class="gift" data-code="{code}"{state}><span class="ornament" aria-hidden="true">{["✧","❄","✴"][i]}</span><b>−{card["percent"]}%</b><span>{html.escape(card["category"])}</span><small>{code or ("Выбрать" if not state else "Выбор сделан")}</small></button>')
        summary = 'Персональная открытка от Праймстанки. Выберите одну скидку: '+', '.join(f'{c["percent"]}% · {c["category"]}' for c in cards)+'.'
        fields = {'__TOKEN__':match[1], '__NAME__':html.escape(row['name']), '__CARDS__':''.join(rendered), '__SUMMARY__':html.escape(summary)}
        return self.send(re.sub('|'.join(fields),lambda m:fields[m[0]],TEMPLATE),mime='text/html; charset=utf-8')

    do_HEAD = do_GET

    def do_POST(self):
        if self.headers.get_content_type() != 'application/json':
            return self.send({'error':'Ожидается JSON'},415)
        try:
            length = int(self.headers.get('Content-Length','0'))
            if not 0 < length <= 8192:
                raise ValueError()
            data = json.loads(self.rfile.read(length))
            if not isinstance(data,dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            return self.send({'error':'Проверьте данные'},400)
        if self.path == '/greetings/create':
            owner = self.manager()
            if owner is None:
                return
            name, cards, request_id = data.get('name'), data.get('cards'), data.get('requestId')
            if not isinstance(name,str) or not 1<=len(name.strip())<=60 or not isinstance(request_id,str) or not re.fullmatch('[a-f0-9-]{36}',request_id):
                return self.send({'error':'Проверьте имя и повторите отправку'},400)
            if not isinstance(cards,list) or len(cards)!=3:
                return self.send({'error':'Настройте три карточки'},400)
            for card in cards:
                if not isinstance(card,dict) or card.get('category') not in CATEGORIES or type(card.get('percent')) is not int or not 1<=card['percent']<=100:
                    return self.send({'error':'Проверьте категории и проценты'},400)
            offers = [dict(category=c['category'],percent=c['percent'],code='ПС27-'+secrets.token_hex(5).upper()) for c in cards]
            with closing(connect()) as db, db:
                db.execute('INSERT INTO gifts(token,owner,request_id,name,cards) VALUES(?,?,?,?,?) ON CONFLICT(owner,request_id) DO NOTHING',
                           (secrets.token_urlsafe(18),owner,request_id,name.strip(),json.dumps(offers,ensure_ascii=False)))
                row = db.execute('SELECT * FROM gifts WHERE owner=? AND request_id=?',(owner,request_id)).fetchone()
            return self.send(receipt(row),201)
        match = PERSONAL.fullmatch(self.path)
        if not match or not match[2]:
            return self.send({'error':'Не найдено'},404)
        choice = data.get('choice')
        if type(choice) is not int or choice not in range(3):
            return self.send({'error':'Выберите одну карточку'},400)
        with closing(connect()) as db, db:
            db.execute('UPDATE gifts SET choice=? WHERE token=? AND choice IS NULL',(choice,match[1]))
            row = db.execute('SELECT * FROM gifts WHERE token=?',(match[1],)).fetchone()
        return self.send(receipt(row)) if row else self.send({'error':'Не найдено'},404)


if __name__ == '__main__':
    with closing(connect()) as db:
        db.execute('CREATE TABLE IF NOT EXISTS gifts(token TEXT PRIMARY KEY,owner INTEGER NOT NULL,request_id TEXT NOT NULL,name TEXT NOT NULL,cards TEXT NOT NULL,choice INTEGER CHECK(choice BETWEEN 0 AND 2),UNIQUE(owner,request_id))')
    ThreadingHTTPServer((os.getenv('GIFT_BIND','127.0.0.1'),int(os.getenv('GIFT_PORT','8097'))),Handler).serve_forever()
