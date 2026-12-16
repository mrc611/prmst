# Proxmox firewall: VLAN 10/20/30

## Топология

- VLAN 10 — сайт: контейнер сайта + `lp-sensor` (три сенсора, stdlib, без сети наружу).
- VLAN 20 — `lp-core`: VM 2 vCPU / 4 GB, Postgres, Redis, MinIO, ClickHouse, NATS, коллекторы. Egress скрапинга — через NAT на третий адрес (или прокси-пул), никогда с IP сайта.
- VLAN 30 — `lp-edge`: LXC 1 vCPU / 1 GB, публичный 443, зеркало + пиксель + приём заявок.

## Правила

```
# Политика по умолчанию
IN  DROP
FORWARD DROP

# lp-edge: публичный 443
IN  lp-edge  TCP dport 443 ACCEPT

# lp-core: только LAN (VLAN 20) и только SSH с ключом
IN  lp-core  TCP dport 22 ACCEPT  source VLAN20
IN  lp-core  DROP

# Сайт (VLAN 10) не имеет доступа к lp-core
IN  lp-core  source VLAN10 DROP
# Сайт не имеет SSH на lp-core; обмен с lp-edge только HTTP + HMAC
OUT lp-core  source VLAN10 DROP

# egress скрапинга только с VLAN20 через NAT на отдельный адрес (не IP сайта)
OUT VLAN20   ACCEPT source VLAN20 !destination VLAN10

# Изоляция сайта: без сети наружу для сенсоров
OUT VLAN10   !destination VLAN30 DROP
```

## Роли БД

- `lp_app` — rw для lp-core.
- `lp_ro` — только чтение.
- У сайта роли в базе leadpipe нет.

## Бэкапы

`vzdump` ночью, снапшот перед каждым деплоем, отдельный бэкап-таргет.
