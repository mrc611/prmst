# Выпуск витрины «Праймстанки»

Команды выполняются в корне проекта. Витрина доступна на [primestanki.ru](https://primestanki.ru/) и встроена в сервис `primestanki-crm.service`. При замене файла сервис ненадолго перезапускается вместе с CRM. Скрипт `deploy/deploy.sh` и прежний процесс GitHub Actions обслуживают отдельный Python-сайт.

## Выпуск из Git

Изменения должны быть закоммичены в локальной ветке. Перед отправкой удобно сохранить прежнюю точку ветки `main`.

```bash
rtk proxy git fetch origin main
rtk proxy git branch "backup/store-$(rtk proxy date -u +%Y%m%d-%H%M%S)" origin/main
rtk proxy bash deploy/store.sh backup
rtk proxy git push origin HEAD:main &&
rtk proxy git fetch origin main &&
rtk proxy bash deploy/store.sh deploy origin/main &&
rtk proxy bash deploy/store.sh status
```

Команда `deploy` принимает имя ветки, тег или SHA. Чтобы исключить гонку при одновременных публикациях, передайте SHA своего отправленного коммита. Команда `rtk proxy bash deploy/store.sh build HEAD` выполняет сборку и тесты локально без подключения к серверу.

Скрипт извлекает выбранную ревизию во временный каталог через `git archive`, устанавливает зависимости по lock-файлу, проверяет TypeScript, собирает Vite и запускает тесты Go. Итоговый исполняемый файл Linux amd64 содержит страницу и статику магазина. Незакоммиченные правки исходников не попадут в сборку.

## Файлы каталога

Для сборки нужны Bash, Git, Python 3, Node.js с npm, Go, shasum и локальная папка `site-client/public/store` с моделью USDZ, логотипом, JSON каталога и фотографиями. Эта папка исключена из Git. В чистом клоне задайте `STORE_ASSETS` с абсолютным путём к сохранённой копии. Скрипт сверяет её с `site-client/store-assets.sha256`, если файл есть в выбранной версии.

При намеренном обновлении каталога сохраните его предыдущую копию отдельно и закоммитьте новую контрольную сумму вместе с изменениями.

```bash
rtk proxy bash deploy/store.sh assets > site-client/store-assets.sha256
```

Для публикации нужен SSH-доступ к серверу магазина с проверенным ключом хоста. Адрес и ключ клиента задаются через `DEPLOY_TARGET` и `DEPLOY_SSH_KEY`. Настройки службы и локальный URL проверки указаны в `deploy/store-server.sh`.

## Резервная копия и откат

`backup` сохраняет действующий исполняемый файл, включая встроенные ресурсы, и его контрольные суммы в `/var/backups/primestanki-crm/<ID>`. Для одного и того же файла используется один ID. База PostgreSQL, переменные окружения и служебные ключи хранятся отдельно. Выпуск не проводит миграции.

`deploy` также делает копию перед заменой. При ошибке перезапуска, несовпадении HTML или сбое проверок HTTP скрипт восстанавливает прежний исполняемый файл. Для ручного отката задайте `BACKUP_ID` из строки `Backup`.

```bash
rtk proxy bash deploy/store.sh rollback "$BACKUP_ID"
rtk proxy bash deploy/store.sh status
```

После выпуска дополнительно проверьте публичный HTTPS. Сумма HTML должна совпасть с напечатанной при сборке.

```bash
rtk proxy curl -fsSL https://primestanki.ru/ | rtk proxy shasum -a 256
```
