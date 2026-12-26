# Праймпарк · передача от 26 декабря 2026

**Работать только локально. Владелец остановил публикацию и push. Не включать загрузку 3D на сайте для посетителей.** Ни Caddy, ни сервисы на сервере не менялись. /primepark пока только будущий адрес. Весь каталог /Users/markazusin/PRIMESTANKI/primepark пока untracked. В родительском репозитории много чужих изменений, не делать git add . из корня. Учитывать AGENTS.md и ~/.codex/RTK.md.

Цель первого этапа — игровой осмотр станков в общем гараже от первого лица, с управлением на телефоне, переходами к каталогу и возможностью видеть других посетителей. Тренажёр ЧПУ запланирован на будущее.

## Локальные материалы

- Из ~/industrial-coagulant-simulator/src адаптированы hangar.ts, sceneryFloor.ts, wear.ts. Вызов buildHangar(scene) строит освещение, пол, стены, стеллажи, разметку и таблички по machines из src/catalog.ts. Сами станки ещё нужно расставить. Размер зала 36 × 36 м, ось Y вверх, задний барьер при z = −10.25.
- Из ~/611city адаптированы worker.ts, motion.ts, bodycam.ts и citizen*.glb. См. оригинал ~/611city/src/main.ts около строки 145. Создать actor, синхронизировать w.x/z/yaw/vx/vz/stride, вызвать BodyCamera.sample и функцию из character(scene,true,model,low). В первом лице передавать first=true для скрытия головы. Проверить видимость рук и ног при наклоне и беге.
- public/models содержит pro, atc, turn в GLB с анимациями и статические *-low.glb. Исходники не менялись. Оба ATC USDZ имеют один SHA-256, для Pro взят GLB с текстурами. В scripts/models.py зафиксирована конвертация. Основные файлы 5.5, 3.5 и 1.8 МиБ, облегчённые суммарно 890 КиБ. Модели ещё не осмотрены в браузере. Не считать материалы и циклы визуально проверенными. Из-за различий в текстурах нужна единая настройка света и PBR.
- В действующем /store/catalog.json проверен код ps-004-01 для VMC 1160. Для TurnY точного совпадения нет. src/catalog.ts связывает VMC с /store/#product/ps-004-01, TurnY с /store/#catalog/turn. Старые прямые URL /catalog/... возвращают 404. Для локального режима взять сохранённый /private/tmp/park26/catalog.json либо проксировать только GET /store/catalog.json.
- src/hall.ts и relay/main.go — прототип общего зала на 24 человека. Локальный WebSocket слушает 127.0.0.1:8843, путь /primepark/ws. Go-бинарник для Linux amd64 собран в /private/tmp/park26/relay, не установлен. Обмен позами не проверен. Временные файлы могут исчезнуть, пересборка возможна из проекта.

## Что делать дальше

1. Создать index.html, src/main.ts, CSS. Сейчас точки входа нет. Зависимости установлены. Исправить npm test, теста tests/park.mjs пока нет. Сделать локальный Vite proxy для /primepark/ws и каталога. Запуск из primepark в отдельных терминалах через rtk proxy go run ./relay и rtk npm run dev.
2. Загружать 3D только после явного действия. Использовать GLTFLoader.setMeshoptDecoder(MeshoptDecoder), import.meta.env.BASE_URL и каталог models/. Сначала показать три low-версии. Подгружать полную версию выбранного станка по запросу, заменить соответствующую preview, добавить AnimationMixer и управление циклом. Сверить масштаб, оси, положение на полу, нормали, прозрачность стекла, анимации дверей и смены инструмента. Не загружать все полные версии на старте.
3. Добавить ходьбу WASD, поворот мышью и пальцем, джойстик, столкновения с границами, стойками и станками, режим осмотра с приближением, карточки из каталога. Не ставить всех гостей в одну точку.
4. Подключить hall с citizen-light.glb, проверить две вкладки, отключение и переподключение. Протестировать 375, 768 и 1440 px, производительность и отсутствие запросов GLB до входа. Прошли только rtk proxy node_modules/.bin/tsc --noEmit для существующих модулей, конвертация и кросс-сборка Go. Полная сборка и игровой тест ещё впереди.
5. Оставить локально до разрешения владельца. При будущей публикации изолировать /primepark/ от сайта и /gms/, настроить отдельный маршрут WebSocket до статического обработчика. Серверное окружение Caddy 2.6.2 в контейнере 100 на pve611. На сервер файлы не отправлялись.

## Повторная конвертация при необходимости

Готовые модели уже в public/models. Для запуска из корня primepark нужны usd-core, numpy и Pillow. Последняя команда с --preview делает облегчённые версии.

```sh
rtk proxy env PYTHONPATH=/private/tmp/park26/deps ~/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python scripts/models.py ../../Downloads /private/tmp/park26/node_modules/.bin/gltfpack
rtk proxy env PYTHONPATH=/private/tmp/park26/deps ~/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python scripts/models.py ../../Downloads /private/tmp/park26/node_modules/.bin/gltfpack --preview
```

## Публикация 26 декабря 2026 (по прямому запросу владельца)

- Сборка `rtk npm run build` опубликована на `https://primestanki.ru/primepark/`: файлы лежат в контейнере 100 на pve611 в `/srv/primepark`, в Caddy добавлены `redir /primepark /primepark/ 308` и `handle_path /primepark/*` с `root * /srv/primepark`, `try_files {path} /index.html`, `file_server`.
- Каталог берётся с действующего `/store/catalog.json`. WebSocket `/primepark/ws` пока не проксируется, общий зал не включён.
- Резервная копия Caddyfile: `/etc/caddy/Caddyfile.bak-primepark-20261226-165641`. В Caddy 2.6.2 `systemctl reload` упал с panic `context: internal error: missing cancel error`; служба поднята через `systemctl start caddy` и проверена. При следующих правках делать копию Caddyfile и проверять `systemctl is-active caddy` и HTTPS.
- Проверки: `rtk npm test` (1440/768/375, ноль GLB до входа, три low-модели, полный Pro по выбору, пауза/возобновление цикла, ходьба и столкновения) и `rtk npm run build` прошли.

## Отдельная задача по Праймснежкам

Управление 0–8 ботами реализовано локально, настройки раздельные для комнаты и одиночной игры. В комнате меняет хозяин. Сборка, TypeScript и tests/room.cjs в Chrome с тремя вкладками прошли. Изменения сохранены в ~/Downloads/snowfall-playground-web-component и /private/tmp/snow-check-26/release/gms/prime-snow-game на ветке games/prime-snow-game. Изменения ботов не закоммичены, не отправлены и не опубликованы. На сайте остаётся предыдущая версия.
