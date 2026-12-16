# Деплой: Vercel + Render + Neon

## Демо сейчас

- Сайт: `https://doctor-lor-demo.vercel.app`
- API: `https://doctor-lor-api.onrender.com`
- БД: Neon `doctor-lor-demo`
- Доступы и секретный путь админки: только в env и `~/.config/doctor-lor/deploy.env` (не в git).
- Telegram live (16.12.2026): бот `@doctorlorPZ_bot`, группа «ДокторЛор`, Render env заданы, Neon `0003 (head)`, webhook `https://doctor-lor-demo.vercel.app/api/telegram/webhook` зарегистрирован, cron-job.org job `9094462` раз в минуту вызывает `POST /internal/notifications/run` → 200; тестовая запись доставлена в группу (`sent`), затем удалена.

> Демо для проверки ИТ-специалистом. Vercel, Render и Neon — не российская инфраструктура. Реальные персональные данные пациентов сюда вводить нельзя. Для продакшена нужен переезд в РФ.
>
> Деплой выполняется только после подтверждения пользователя. Пароли и секретный путь админки в этот файл не записываются.

## 0. Что где живёт

| Компонент | Платформа | Корень |
|---|---|---|
| Next.js: сайт, gate, админка | Vercel | `web/` |
| FastAPI: API, auth, запись | Render | `api/` |
| PostgreSQL | Neon | проект `doctor-lor-demo` |

Браузер общается только с Vercel. Next.js server-side проксирует запросы в FastAPI с `API_INTERNAL_TOKEN`; прямой доступ к API без токена — 401.

## 1. Подготовка репозитория

```bash
cd /home/vlad/doctor-lor-12.2026
git status --short
git check-ignore -v .env web/.env.local api/local.db
```

Проверить, что в git не попадут:
- `.env`, `web/.env.local`;
- `api/local.db`, бэкапы;
- секретный `ADMIN_ENTRY_PATH` и пароли.

Создать приватный репозиторий и запушить:

```bash
gh repo create doctor-lor-demo --private --source=. --remote=origin --push
```

Или использовать существующий репозиторий — тогда `git remote add origin ...` и `git push -u origin master`.

## 2. Neon

Проект уже создан:

- имя: `doctor-lor-demo`
- регион: `aws-eu-central-1`
- Postgres: 16
- ID: `curly-credit-89750183`

В Neon Console: Project → Connect → Pooled connection string. Формат:

```text
postgresql://USER:PASSWORD@HOST/neondb?sslmode=require
```

Приложение само приводит `postgresql://` к `postgresql+psycopg://`. В Render вставлять строку как есть.

## 3. Render (FastAPI)

Нужен аккаунт Render через GitHub. В репозитории есть `render.yaml`; можно создать Blueprint:

1. Render → New → Blueprint.
2. Подключить GitHub-репозиторий.
3. Render прочитает `render.yaml` и создаст web service `doctor-lor-api`.
4. Заполнить секретные env (см. таблицу) вручную, если они не подставлены.

Либо вручную: New → Web Service:

- Root Directory: `api`
- Runtime: Python 3
- Build: `pip install -r requirements.txt`
- Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Health Check Path: `/health`

Env:

| Переменная | Значение |
|---|---|
| `APP_ENV` | `production` |
| `DATABASE_URL` | pooled-строка Neon |
| `API_INTERNAL_TOKEN` | длинный случайный секрет, общий с Vercel |
| `JWT_SECRET` | длинный случайный секрет |
| `DEMO_ADMIN_USERNAME` | `lyzlov` |
| `DEMO_ADMIN_PASSWORD` | пароль админа для seed; хранить в env |
| `NOTIFICATIONS_ENABLED` | legacy-флаг старого mock-журнала (не управляет Telegram) |
| `TELEGRAM_ENABLED` | `true` для реальной отправки; `false` — строки остаются `planned`, отправки нет |
| `TELEGRAM_BOT_TOKEN` | токен бота от @BotFather (секрет; локально `~/.config/doctor-lor/telegram-bot.env`, chmod 600) |
| `TELEGRAM_BOT_USERNAME` | `@doctorlorPZ_bot` (без @ тоже допустим) |
| `TELEGRAM_ADMIN_CHAT_ID` | отрицательный chat_id рабочей группы «ДокторЛор» (секрет/конфиг; пусто — уведомления в группу skipped) |
| `TELEGRAM_WEBHOOK_SECRET` | случайный секрет для `X-Telegram-Bot-Api-Secret-Token` (fail closed) |
| `CRON_SECRET` | случайный секрет для `X-Cron-Token` на `/internal/notifications/run` (fail closed) |
| `TIMEZONE` | `Europe/Moscow` |
| `PYTHON_VERSION` | `3.12.7` |

После первого деплоя — Render Shell:

```bash
cd api
alembic upgrade head
DEMO_ADMIN_PASSWORD="$DEMO_ADMIN_PASSWORD" python -m app.seed
```

Проверка:

```bash
curl https://<render-service>.onrender.com/health
# {"status":"ok","db":"ok"}
```

Free tier Render засыпает после простоя — первый запрос может быть медленным.

## 4. Vercel (Next.js)

Vercel → Add New → Project → Import Git Repository.

- Root Directory: `web`
- Framework Preset: Next.js
- Install Command: `npm install`
- Build Command: `npm run build`

Env (Production и Preview, если нужно):

| Переменная | Значение |
|---|---|
| `DEMO_PASSWORD` | пароль на вход в демо |
| `DEMO_SESSION_SECRET` | длинный случайный секрет для cookie/HMAC |
| `API_BASE_URL` | `https://<render-service>.onrender.com` |
| `API_INTERNAL_TOKEN` | тот же секрет, что в Render |
| `ADMIN_ENTRY_PATH` | случайный секретный путь, например `/panel-xxxxxxxx` |
| `NEXT_PUBLIC_SITE_URL` | `https://<vercel-project>.vercel.app` |
| `RATE_LIMIT_MODE` | `api` |

`ADMIN_ENTRY_PATH` — только server-side env; не `NEXT_PUBLIC_*`. После деплоя прямой `/admin` должен отдавать 404.

CLI-вариант:

```bash
cd web
npx vercel link
npx vercel --prod
```

Секреты добавлять через `vercel env add` или dashboard; не печатать в терминал.

## 5. Проверка после деплоя

1. `https://<vercel-project>.vercel.app/gate` → 200.
2. Неверный пароль → 401; верный → cookie и главная.
3. `/admin` → 404.
4. `https://<vercel-project>.vercel.app<ADMIN_ENTRY_PATH>` → gate → login.
5. Логин `lyzlov` + `DEMO_ADMIN_PASSWORD` → dashboard.
6. Создать запись через `/zapis` → она видна в админке.
7. Изменить цену услуги → проверить `/uslugi`.
8. Изменить `home.hero` → проверить главную.
9. `/admin` с gate/admin cookie → всё равно 404.
10. `robots.txt` → disallow all; meta noindex.

## 6. Переменные и секреты

- Vercel: `DEMO_PASSWORD`, `DEMO_SESSION_SECRET`, `API_INTERNAL_TOKEN`, `ADMIN_ENTRY_PATH` (вебхук Telegram переиспользует `API_BASE_URL`/`API_INTERNAL_TOKEN`, новых Vercel env не требует).
- Render: `DATABASE_URL`, `API_INTERNAL_TOKEN`, `JWT_SECRET`, `DEMO_ADMIN_PASSWORD`, `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`.
- Neon: connection string только в Render env.
- Локально: `.env`, `web/.env.local`, `~/.config/doctor-lor/deploy.env`, `~/.config/doctor-lor/telegram-bot.env` — gitignored/вне git; токен бота не печатать в чат/логи.
- После смены `DEMO_SESSION_SECRET` старые gate-cookie и HMAC-rewrite перестают работать; после смены `JWT_SECRET` старые админ-сессии отзываются.
- После смены `ADMIN_ENTRY_PATH` старый путь перестаёт работать после redeploy.

## 7. Откат

- Vercel → Deployments → предыдущий → Promote.
- Render → Rollback.
- Neon: для демо можно пересоздать БД/проект; миграции вперёд не откатывать без бэкапа.
- Пароль/путь: сменить env и redeploy.
- Если секрет попал в git: удалить из истории, сменить все секреты, перевыпустить cookie/JWT.

## 8. Ограничения демо

- Реальные Telegram-уведомления есть; SMS/email/MAX не подключены.
- Telegram в РФ может быть недоступен пациенту без VPN/прокси (отправка идёт с зарубежного Render).
- Нет онлайн-оплаты.
- Нет реальных ПДн.
- Нет полного соответствия 152-ФЗ/118н/ПП 659; юридические тексты — черновики.
- Vercel/Neon/Render не РФ.
- Render free tier засыпает.
- 2FA/IP allowlist для админки не включены.

## 9. Если что-то пошло не так

- **Vercel build fails:** проверить root `web`, Node 20+, `npm install`.
- **API 500 на старте:** `APP_ENV=production`, `DATABASE_URL` PostgreSQL, `API_INTERNAL_TOKEN`/`JWT_SECRET` сильные; dev-заглушки запрещены.
- **Запись 503:** Render спит/недоступен; проверить `/health`.
- **Админка 404:** `ADMIN_ENTRY_PATH` не задан/неверный; fail closed.
- **Gate 503:** `RATE_LIMIT_MODE=api`, Render недоступен; gate fail closed.
- **Данные не появляются:** проверить `/public/services`/`/public/content` с токеном; публичные страницы fallback на статику.

## 10. Telegram-уведомления: настройка и проверка

Бот создаётся в @BotFather (в РФ — через VPN/прокси): `/newbot`, имя «Доктор Лор», username вида `DoctorLorPZ_bot`. Токен сохраняется только локально в `~/.config/doctor-lor/telegram-bot.env` (chmod 600) и в Render env; в git/чат не вставлять.

1. **Миграция Neon:**
   ```bash
   cd api
   alembic upgrade head
   alembic current   # ожидается 0003 (head)
   ```
   Миграция 0003 создаёт `telegram_bindings`, добавляет поля доставки и новые enum-значения (`telegram`, `admin_new_booking`, `planned/sending/sent/failed`, `consent_type=telegram`), сохраняя старые mock-строки.
2. **Render env:** выставить `TELEGRAM_ENABLED=true`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME=@doctorlorPZ_bot`, `TELEGRAM_ADMIN_CHAT_ID` (отрицательный id рабочей группы), `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`; передеплоить сервис `doctor-lor-api`. Секреты `*_WEBHOOK_SECRET`/`CRON_SECRET` — длинные случайные (например, `python3 -c "import secrets;print(secrets.token_hex(32))"`), хранить в Render env и локально, не печатать.
3. **Webhook Telegram** — после деплоя Vercel с маршрутом `/api/telegram/webhook` (в `web/proxy.ts` он исключён из gate-matcher; FastAPI всё равно проверяет `X-Telegram-Bot-Api-Secret-Token`):
   ```bash
   # токен читается из локального env-файла, не печатается
   python3 - <<'PY'
   import json, urllib.request, urllib.parse
   from pathlib import Path
   env = dict(l.split('=',1) for l in Path('/home/vlad/.config/doctor-lor/telegram-bot.env').read_text().splitlines() if '=' in l)
   token = env['TELEGRAM_BOT_TOKEN'].strip()
   secret = env['TELEGRAM_WEBHOOK_SECRET'].strip()
   data = urllib.parse.urlencode({
       'url': 'https://doctor-lor-demo.vercel.app/api/telegram/webhook',
       'secret_token': secret,
       'allowed_updates': json.dumps(['message']),
   }).encode()
   print(json.load(urllib.request.urlopen(f'https://api.telegram.org/bot{token}/setWebhook', data=data)))
   print(json.load(urllib.request.urlopen(f'https://api.telegram.org/bot{token}/getWebhookInfo')))
   PY
   ```
   Проверить: в группе «ДокторЛор» бот @doctorlorPZ_bot должен быть участником; для привязки пациента он открывает личную ссылку `/start <token>` в private-чате и нажимает Start. `/stop` отключает привязку.
4. **Внешний cron** (раз в минуту; Render free tier засыпает, внешний триггер будит API):
   - URL: `POST https://doctor-lor-api.onrender.com/internal/notifications/run`
   - заголовок: `X-Cron-Token: <CRON_SECRET>`
   - тело не нужно; ответ `{"sent":N,"skipped":N,"failed":N,"retried":N}`.
   Настроить бесплатный внешний cron (например, cron-job.org) на 1 минуту с этим заголовком; без него уведомления останутся `planned`.
   Ручная проверка:
   ```bash
   curl -s -X POST https://doctor-lor-api.onrender.com/internal/notifications/run \
     -H "X-Cron-Token: $CRON_SECRET"
   ```
   Без заголовка/с неверным секретом — 401. При `TELEGRAM_ENABLED=false` вернутся нули, ничего не отправится.
5. **Проверка:** открыть `/zapis`, отметить Telegram-согласие, ввести телефон, нажать «Подключить Telegram», открыть бота и нажать Start; создать тестовую запись → в группе «ДокторЛор» должно прийти уведомление о новой записи, а в админке → «Уведомления» — статусы `sent`/`planned`/`skipped`; при привязке пациента — подтверждение и (по мере наступления) напоминания за 24 ч/1 ч. После проверки тестовые записи/привязки удалить.
6. **Откат/выключение:** поставить `TELEGRAM_ENABLED=false` и передеплоить Render (строки останутся `planned`); отозвать токен в @BotFather `/revoke` и обновить env; при необходимости `alembic downgrade 0002` (удалит строки с новыми enum-значениями и таблицу `telegram_bindings` — только после бэкапа).
