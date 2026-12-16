# Runbook

## Поднять: cp .env.example .env && docker compose up -d && make migrate
## Добавить зеркало: insert into mirror_source(slug, origin) values ('kami','https://kami-stanki.ru');
## Проверить: curl -s https://edge/m/kami | grep -c "$TRACK_NUMBER"
## Заблокировали хост: select * from host_state; update host_state set state='degraded';
## Распарковать вручную: update host_state set state='clean', until=null where host='kami-stanki.ru';
## Добавить прокси: дописать PROXY_LIST, перезапустить collector
## Отозвать контакт: update contact set unsubscribed=true where id=$1;
## Входящие каналы без звонков (Avito, Telegram, chipmaker, hh, VK): docs/channels-inbound.md
