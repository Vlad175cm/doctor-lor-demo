# Код и структура проекта

> Техническая карта для ИТ-специалиста и будущего разработчика. Секреты, пароли и реальный `ADMIN_ENTRY_PATH` здесь не хранятся — они только в env.

## 1. Что это

Демо-сайт ЛОР-кабинета «Доктор ЛОР» (Переславль-Залесский): публичные страницы, онлайн-запись на консультации, скрытая админ-панель, mock-журнал уведомлений. Демо закрыто паролем и не предназначено для реальных персональных данных.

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
doctor-lor-13.12.2026/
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
      notifications.py      # mock-журнал
      seed.py               # демо-данные
      routers/
        public.py           # /public/*: слоты, запись, услуги, контент
        admin_auth.py       # /admin/login, /admin/me
        admin.py            # /admin/*: dashboard, записи, расписание, услуги, контент, users, audit
        internal.py         # /internal/attempts для gate
    alembic/                # миграции 0001, 0002
    tests/                  # pytest
    requirements.txt
    Dockerfile
  web/                      # Next.js
    app/
      layout.tsx            # root layout, metadata, шрифт
      globals.css           # токены, компоненты, доступность
      gate/                 # парольный экран
      (site)/               # публичные страницы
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
    components/             # header/footer, booking-form, admin/*
    lib/                    # content, api, booking, gate, admin, public-data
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

- Слоты считаются на лету: шаблон недели + исключения + существующие записи; обед 13:00–13:15, cutoff 2 ч, горизонт 30 дней.
- Partial unique index защищает точный дубль; process-local lock — пересечения в одном инстансе.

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
| GET | `/public/slots?date&service_id` | свободные слоты |
| POST | `/public/appointments` | создать запись + согласия + mock-уведомления |
| GET | `/public/appointments/{public_id}` | детали |
| POST | `/public/appointments/{public_id}/cancel` | отмена |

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
| GET | `/admin/notifications` |
| GET | `/admin/audit` (owner) |
| GET/POST | `/admin/users` (owner), PATCH/DELETE `/admin/users/{id}` (owner) |

### Внутренний

| Метод | Путь | Назначение |
|---|---|---|
| POST | `/internal/attempts` | rate limit gate (200 `{allowed}`) |

## 8. Данные

Основные таблицы:

- `doctors`, `service_categories`, `services` — врач и прайс.
- `schedule_templates`, `schedule_exceptions` — расписание.
- `appointments`, `consent_logs`, `notification_logs` — записи и журналы.
- `site_contents` — редактируемый контент.
- `admin_users`, `login_attempts`, `audit_logs` — доступы и аудит.

Подробнее: `docs/DATABASE.md`.

## 9. Безопасность

- Gate: HMAC cookie `demo_access`, HttpOnly, SameSite=Lax, Secure на HTTPS, 8 ч.
- Admin: JWT HS256 в HttpOnly `admin_token`; API проверяет подпись и пользователя; logout очищает cookie.
- API: `X-Internal-Token` на всех `/public`, `/admin`, `/internal`; браузер не видит токен.
- Rate limit: 5 ошибок / 10 минут для gate и admin; `/internal/attempts`.
- Секретный путь админки: `/admin` → 404, HMAC-rewrite секретного пути.
- Noindex/robots disallow all; демо не индексируется.
- PII: демо-данные вымышленные; реальные ПДн вводить нельзя.
- Внутренние документы (`docs/`) не публикуются.

## 10. Локальный запуск

```bash
cd /home/vlad/doctor-lor-13.12.2026
set -a && . ./.env && set +a

# API на SQLite
cd api
APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db alembic upgrade head
APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db DEMO_ADMIN_PASSWORD=... python -m app.seed
APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db \
  API_INTERNAL_TOKEN=... JWT_SECRET=... \
  uvicorn app.main:app --host 127.0.0.1 --port 8000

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
| API | `. .venv/bin/activate && APP_ENV=test pytest api/tests -q` |
| Web unit | `cd web && npm run test:unit` |
| Web типы/линт | `npm run typecheck && npm run lint` |
| Web E2E | `PLAYWRIGHT_CHROME_PATH=... npx playwright test` |
| Сборка | `npm run build` |

Chrome для E2E лежит в `/tmp/opencode/doctor-lor-chrome/chrome-linux64/chrome`.

## 12. Деплой

- Vercel: `web/`, root directory `web`.
- Render: `api/`, `render.yaml`.
- Neon: Postgres, pooled connection string.
- Полные шаги, env и seed: `docs/DEPLOY.md`.

## 13. Частые задачи

- **Изменить текст на главной:** админка → Контент → `home.hero`/`home.about`; fallback — `web/lib/content.ts`.
- **Изменить цену:** админка → Услуги; публичный `/uslugi` и запись читают API.
- **Изменить расписание:** админка → Расписание; время 24 ч `ЧЧ:ММ`.
- **Заблокировать день:** Расписание → Исключения → «Закрыть весь день».
- **Создать администратора:** Пользователи → Новый пользователь; owner-only.
- **Сменить пароль админа:** Пользователи → Изменить → новый пароль.
- **Сменить секретный путь:** `ADMIN_ENTRY_PATH` в env + redeploy; старый перестаёт работать.
- **Отключить онлайн-запись:** `is_bookable_online=false` у услуги или скрыть форму; телефон остаётся.

## 14. Где искать ошибки

- API: `api/app/main.py`, логи Render.
- Gate/admin proxy: `web/app/api/gate`, `web/app/api/admin`, `web/proxy.ts`.
- Booking: `web/components/booking-form.tsx`, `api/app/routers/public.py`.
- Admin UI: `web/app/admin/(panel)/*`, `web/components/admin/*`.
- Публичный контент: `web/lib/public-data.ts`, `web/lib/content.ts`.
- Миграции: `api/alembic/versions`.
