# Код и структура проекта

> Техническая карта для ИТ-специалиста и будущего разработчика. Секреты, пароли и реальный `ADMIN_ENTRY_PATH` здесь не хранятся — они только в env.

## 1. Что это

Демо-сайт ЛОР-кабинета «Доктор ЛОР» (Переславль-Залесский): публичные страницы, онлайн-запись на консультации, скрытая админ-панель, Telegram-уведомления (пациенту и в рабочую группу), журнал уведомлений. Демо закрыто паролем и не предназначено для реальных персональных данных.

## 2. Стек

| Слой | Технологии |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, `@fontsource-variable/onest` |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic 2 |
| БД | PostgreSQL (Neon) на деплое; SQLite в локальных тестах |
| Auth | argon2 (`pwdlib`), JWT HS256 (stdlib), HttpOnly cookies, HMAC gate |
| Тесты | pytest + httpx, Vitest, Playwright |
| Инфраструктура | Vercel (web), Render (API), Neon (Postgres) |
| Документы | Markdown в `docs/` |

## 3. Дерево репозитория

```text
doctor-lor-12.2026/
  api/                      # FastAPI
    app/
      main.py               # создание app, health, роутеры, маскирование 422
      config.py             # env, production-guard, timezone
      db.py                 # engine/session/Base
      models.py             # SQLAlchemy-модели
      schemas.py            # публичные схемы
      admin_schemas.py      # админские схемы
      security.py           # argon2, JWT, rate-limit ключи
      deps.py               # require_internal/admin/owner
      slots.py              # генерация слотов
      booking_rules.py      # матрица услуг, возраст
      booking_lock.py       # process-local lock
      booking_limits.py     # границы дат 1900–2100
      notifications.py      # план Telegram-уведомлений и идемпотентный dispatch
      telegram.py           # stdlib-клиент Telegram Bot API (sendMessage)
      seed.py               # демо-данные
      routers/
        public.py           # /public/*: слоты (slots/all_slots), запись, услуги, контент, Telegram-ссылка
        admin_auth.py       # /admin/login, /admin/me
        admin.py            # /admin/*: dashboard, записи, расписание, услуги, контент, уведомления, users, audit
        internal.py         # /internal/attempts для gate
        telegram.py         # /internal/notifications/run (cron), /internal/telegram/webhook
    alembic/                # миграции 0001, 0002, 0003 (Telegram)
    tests/                  # pytest
    requirements.txt
    Dockerfile
  web/                      # Next.js
    app/
      layout.tsx            # root layout, metadata, шрифт
      globals.css           # токены, компоненты, доступность
      gate/                 # парольный экран
      (site)/               # публичные страницы (SSR; /zapis — слоты disabled + Telegram-блок)
        page.tsx            # главная
        vrach/              # врач
        uslugi/             # услуги/цены
        zapis/              # запись
        informaciya/        # информация и юрдокументы
        kontakty/           # контакты
        poisk/              # поиск
        karta-sajta/        # карта сайта
      admin/                # скрытая админка
        login/              # вход
        (panel)/            # dashboard, calendar, appointments, schedule, services, content, notifications, users, audit
      api/
        gate/               # проверка пароля, cookie
        public/             # server-side прокси в FastAPI
        admin/              # login/logout и прокси админки
        telegram/webhook/   # прокси апдейтов Telegram в FastAPI (вне gate, проверка секрета в API)
    components/             # header/footer, booking-form (SlotPicker, Telegram-блок), admin/*
    lib/                    # content, api, booking, gate, admin, public-data, admin-calendar, admin-data, telegram-webhook
    public/images/          # логотип, фото врача
    tests/                  # Playwright
    next.config.ts
    package.json
  docs/                     # эта документация
  docker-compose.yml        # опциональный локальный Postgres
  Makefile
  render.yaml               # Render Blueprint
  .env.example              # только имена/заглушки
```

## 4. Как идёт запрос

### Публичная страница

```text
браузер → Vercel/Next.js → (SSR) → server fetch с X-Internal-Token → Render/FastAPI → Neon
```

- Next.js server-side читает контент/услуги из API; при недоступном API — статический fallback из `web/lib/content.ts`.
- Браузер не видит `API_INTERNAL_TOKEN`.

### Запись

```text
/zapis → /api/public/services, /api/public/slots, POST /api/public/appointments
      → Next.js route handler (internal token, X-Client-IP/UA) → FastAPI → Neon
```

- Слоты считаются на лету: `generate_slot_grid()` — 10-мин сетка рабочего дня, обед только если в шаблоне заданы оба поля, исключения блокируют интервал (не меняют часы), cutoff 2 ч, горизонт 30 дней. `GET /public/slots` возвращает `slots` (свободные), `all_slots` (`start_at/available/reason`: `past`, `cutoff`, `horizon`, `booked`, `exception`, `lunch`) и `day_closed`.
- Partial unique index защищает точный дубль; process-local lock — пересечения в одном инстансе.
- Telegram: при записи создаются `notification_logs` (`admin_new_booking` всегда; пациенту `confirmation`/`reminder_24h`/`reminder_1h` при `consents.telegram=true`, прошедшие напоминания — `skipped`). `POST /internal/notifications/run` (X-Cron-Token) запускает идемпотентный `dispatch_due_notifications()`; `POST /public/telegram/link` выдаёт deep-link с одноразовым токеном (в БД SHA-256, TTL 30 мин); `POST /internal/telegram/webhook` (X-Telegram-Bot-Api-Secret-Token) обрабатывает private `/start <token>` и `/stop`.

### Админка

```text
/<SECRET_ADMIN_PATH> → Next.js proxy: HMAC rewrite → внутренний /admin/*
  → admin login (JWT) → /api/admin/* → FastAPI (X-Internal-Token + Bearer JWT)
```

- Прямой `/admin` и `/admin/login` → 404.
- Секретный путь `ADMIN_ENTRY_PATH` — server-only env; в публичном UI/бандле его нет.
- JWT в HttpOnly cookie `admin_token`; API проверяет подпись/срок/пользователя.
- Owner-only: users, audit. Остальные админ-разделы — owner/admin.

## 5. Публичные страницы

| URL | Файл | Что менять |
|---|---|---|
| `/` | `web/app/(site)/page.tsx` | hero, блоки, тексты, порядок |
| `/vrach` | `web/app/(site)/vrach/page.tsx` | биография, образование, фото |
| `/uslugi` | `web/app/(site)/uslugi/page.tsx`, `components/services-catalog.tsx` | каталог, фильтры, цены |
| `/zapis` | `web/app/(site)/zapis/page.tsx`, `components/booking-form.tsx` | форма записи |
| `/informaciya` | `web/app/(site)/informaciya/*` | юрдокументы |
| `/kontakty` | `web/app/(site)/kontakty/page.tsx` | адрес, телефоны, карта |
| `/poisk` | `web/app/(site)/poisk/page.tsx` | поиск |
| `/karta-sajta` | `web/app/(site)/karta-sajta/page.tsx` | карта сайта |
| `/gate` | `web/app/gate/page.tsx` | парольный экран |

Контент: `web/lib/content.ts` (статика/fallback), API `SiteContent` (редактируется в админке).
Цены/услуги: API `services` (админка), fallback — `web/lib/content.ts`.
Форматирование: `web/lib/format.ts`, `web/lib/booking.ts`, `web/lib/admin-format.ts`.

## 6. Админка

| Раздел | URL (от секретного base) | Файл |
|---|---|---|
| Вход | `/login` | `app/admin/login/*` |
| Обзор | `/` | `app/admin/(panel)/page.tsx` |
| Календарь | `/calendar` | `calendar-client.tsx` |
| Записи | `/appointments` | `appointments-client.tsx` |
| Расписание | `/schedule` | `schedule-client.tsx` |
| Услуги | `/services` | `services-client.tsx` |
| Контент | `/content` | `content-client.tsx` |
| Уведомления | `/notifications` | `notifications-client.tsx` |
| Пользователи | `/users` | `users-client.tsx` |
| Аудит | `/audit` | `audit-client.tsx` |

Общие компоненты: `web/components/admin/admin-shell.tsx`, `admin-ui.tsx`, `time-input.tsx`, `admin.css`.
Прокси админки: `web/app/api/admin/[...path]/route.ts`; login/logout — отдельные route handlers.
Секретный путь: `web/lib/admin-path.ts`, `web/proxy.ts`.

## 7. API

### Публичные (`X-Internal-Token`)

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/health` | health + БД |
| GET | `/public/services` | 32 услуги с id/slug/price/duration |
| GET | `/public/content/{key}` | контент (`home.hero`, `home.about`, `contacts`, `legal.requisites`) |
| GET | `/public/slots?date&service_id` | `{slots, all_slots, day_closed}`: свободные старты + вся сетка с причинами |
| POST | `/public/telegram/link` | `{phone, consent:true}` → deep-link `https://t.me/<bot>?start=<token>`; 503 если Telegram выключен |
| POST | `/public/appointments` | создать запись + согласия (`pd`, `reminders`, `telegram`) + Telegram-уведомления |
| GET | `/public/appointments/{public_id}` | детали |
| POST | `/public/appointments/{public_id}/cancel` | отмена; planned-напоминания → `skipped` |

### Админские (`X-Internal-Token` + Bearer JWT)

| Метод | Путь |
|---|---|
| POST | `/admin/login`, GET `/admin/me` |
| GET | `/admin/dashboard` |
| GET/POST | `/admin/appointments`, PATCH `/admin/appointments/{id}` |
| GET/PUT | `/admin/schedule/template` |
| GET/POST | `/admin/schedule/exceptions`, DELETE `/admin/schedule/exceptions/{id}` |
| GET/POST | `/admin/services`, PATCH/DELETE `/admin/services/{id}` |
| GET/PUT | `/admin/content/{key}` |
| GET | `/admin/notifications` (канал, тип, статус, `sent_at/failed_at/attempts/provider_message_id/error`, без `chat_id`) |
| GET | `/admin/audit` (owner) |
| GET/POST | `/admin/users` (owner), PATCH/DELETE `/admin/users/{id}` (owner) |

### Внутренние

| Метод | Путь | Защита / назначение |
|---|---|---|
| POST | `/internal/attempts` | `X-Internal-Token`; rate limit gate/admin |
| POST | `/internal/notifications/run` | `X-Cron-Token` (`CRON_SECRET`, fail closed 401); идемпотентная отправка Telegram |
| POST | `/internal/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` (`TELEGRAM_WEBHOOK_SECRET`, fail closed 401); только private `/start <token>` и `/stop`; `/start` rate limit 1/5 с на chat_id |
| GET | `/health` | без токена; проверка API+БД |

## 8. Данные

Основные таблицы:

- `doctors`, `service_categories`, `services` — врач и прайс.
- `schedule_templates`, `schedule_exceptions` — расписание.
- `appointments`, `consent_logs`, `notification_logs` — записи и журналы (в `notification_logs`: `channel=telegram`, статусы `planned/sending/sent/failed/skipped` + legacy mock, `sent_at/failed_at/locked_at/attempts/provider_message_id/error/recipient_chat_id`).
- `telegram_bindings` — привязка телефон → `chat_id`/`is_active`/`token_hash` (SHA-256)/`token_expires_at`/метаданные согласия (`consent_granted_at`, версия, IP-хеш, UA).
- `site_contents` — редактируемый контент.
- `admin_users`, `login_attempts`, `audit_logs` — доступы и аудит.

Подробнее: `docs/DATABASE.md`.

## 9. Безопасность

- Gate: HMAC cookie `demo_access`, HttpOnly, SameSite=Lax, Secure на HTTPS, 8 ч.
- Admin: JWT HS256 в HttpOnly `admin_token`; API проверяет подпись и пользователя; logout очищает cookie.
- API: `X-Internal-Token` на `/public`, `/admin`, `/internal/attempts`; браузер не видит токен. Webhook Telegram (`/internal/telegram/webhook`) проверяет `X-Telegram-Bot-Api-Secret-Token`, cron (`/internal/notifications/run`) — `X-Cron-Token`; пустой/неверный секрет → 401 (fail closed).
- Rate limit: 5 ошибок / 10 минут для gate и admin; `/internal/attempts`; `/start` бота — 1/5 с на chat_id (in-memory).
- Секретный путь админки: `/admin` → 404, HMAC-rewrite секретного пути. Webhook Telegram исключён из gate-matcher, но защищён секретом Telegram.
- Telegram-привязка: deep-link токен 48 hex, одноразовый, TTL 30 минут, в БД SHA-256; `/start` только private-чат.
- Noindex/robots disallow all; демо не индексируется.
- PII: демо-данные вымышленные; реальные ПДн вводить нельзя. `payload_preview` и ошибки Telegram-клиента без ФИО/телефона/chat_id/токена; `chat_id` не отдаётся админ-API.
- Внутренние документы (`docs/`) не публикуются.

## 10. Локальный запуск

```bash
cd /home/vlad/doctor-lor-12.2026
set -a && . ./.env && set +a

# API на SQLite
cd api
APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db ../.venv/bin/alembic upgrade head
APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db DEMO_ADMIN_PASSWORD=... ../.venv/bin/python -m app.seed
APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db \
  API_INTERNAL_TOKEN=... JWT_SECRET=... \
  ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

# Web (в другом терминале)
cd web
npm install
API_BASE_URL=http://127.0.0.1:8000 API_INTERNAL_TOKEN=... \
  RATE_LIMIT_MODE=api DEMO_PASSWORD=... DEMO_SESSION_SECRET=... \
  ADMIN_ENTRY_PATH=/your-secret-path \
  npm run dev -- --port 3300
```

`web/.env.local` — локальные секреты, gitignored.

## 11. Тесты

| Что | Команда |
|---|---|
| API | `APP_ENV=test .venv/bin/python -m pytest api/tests -q` (258 passed; у `.venv/bin/pytest` может быть устаревший shebang после переноса каталога) |
| Web unit | `cd web && npm run test:unit` (185 passed, 14 файлов) |
| Web типы/линт | `cd web && npm run typecheck && npm run lint` |
| Web E2E | `cd web && PLAYWRIGHT_CHROME_PATH=... npx playwright test` (84 сценария; в окружении без Chromium не запускались) |
| Сборка | `cd web && npm run build` |

Chrome для E2E в этом окружении отсутствует; при наличии `PLAYWRIGHT_CHROME_PATH` или установленного Playwright Chromium.

## 12. Деплой

- Vercel: `web/`, root directory `web`.
- Render: `api/`, `render.yaml`.
- Neon: Postgres, pooled connection string; миграция 0003 добавляет Telegram-таблицу/поля/статусы.
- Telegram: `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET` в Render env; webhook `POST /api/telegram/webhook`; внешний cron раз в минуту на `POST /internal/notifications/run` с `X-Cron-Token`.
- Полные шаги, env, webhook/cron и seed: `docs/DEPLOY.md`.

## 13. Частые задачи

- **Изменить текст на главной:** админка → Контент → `home.hero`/`home.about`; fallback — `web/lib/content.ts`.
- **Изменить цену:** админка → Услуги; публичный `/uslugi` и запись читают API.
- **Изменить расписание:** админка → Расписание; время 24 ч `ЧЧ:ММ`.
- **Заблокировать день:** Расписание → Исключения → «Закрыть весь день».
- **Создать администратора:** Пользователи → Новый пользователь; owner-only.
- **Сменить пароль админа:** Пользователи → Изменить → новый пароль.
- **Сменить секретный путь:** `ADMIN_ENTRY_PATH` в env + redeploy; старый перестаёт работать.
- **Отключить онлайн-запись:** `is_bookable_online=false` у услуги или скрыть форму; телефон остаётся.
- **Выключить Telegram-уведомления:** `TELEGRAM_ENABLED=false` в Render env + redeploy (строки остаются `planned`); для полного отключения также убрать внешний cron.
- **Проверить отправку вручную:** `curl -s -X POST https://doctor-lor-api.onrender.com/internal/notifications/run -H "X-Cron-Token: $CRON_SECRET"`; статусы — в админке → «Уведомления».

## 14. Где искать ошибки

- API: `api/app/main.py`, логи Render.
- Gate/admin proxy: `web/app/api/gate`, `web/app/api/admin`, `web/proxy.ts`.
- Booking: `web/components/booking-form.tsx`, `api/app/routers/public.py`.
- Admin UI: `web/app/admin/(panel)/*`, `web/components/admin/*`.
- Публичный контент: `web/lib/public-data.ts`, `web/lib/content.ts`.
- Миграции: `api/alembic/versions`.
