# Doctor Lor Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Собрать защищённую паролем демо-версию сайта клиники «Доктор ЛОР» с онлайн-записью на консультации, админкой, mock-журналом уведомлений и деплоем на Vercel + Render + Neon.

**Architecture:** Два приложения в одном репозитории: `web/` — Next.js (React, SSR, парольный gate, публичные страницы, админ-UI), `api/` — FastAPI + PostgreSQL (расписание, слоты, записи, согласия, auth, аудит, mock-уведомления). Браузер общается только с Next.js; Next.js server-side проксирует запросы в FastAPI с внутренним токеном. Это позволяет держать API закрытым и проверять gate в одном месте.

**Tech Stack:** Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS 4), FastAPI, SQLAlchemy 2.0, Alembic, Pydantic 2, PostgreSQL, pytest, Playwright, Docker Compose, Vercel, Render, Neon.

**Spec:** `docs/plans/2026-12-13-doctor-lor-questions.md` (раздел «Демо-версия для ИТ-специалиста») и `docs/PROJECT.md`.

## Global Constraints

- Только демо. Реальные персональные данные пациентов не вводить; в seed и тестах — вымышленные ФИО и телефоны.
- Vercel, Render и Neon — не российская инфраструктура. Для продакшена обязателен переезд в РФ; на публичной gate-странице только «Сайт в разработке», честное описание демо — в `docs/REVIEW.md`.
- Пароль сайта: только `DEMO_PASSWORD` в env. В код, git, README и тесты не попадает.
- Админ: username `lyzlov`, пароль только `DEMO_ADMIN_PASSWORD` в env; в БД хранится argon2-хеш. Для демо пароль совпадает с паролем сайта, для продакшена их нужно развести.
- Уведомления: `NOTIFICATIONS_ENABLED=false`. Никаких реальных SMS, email, MAX, Telegram. Только записи в `notification_log` со статусом `mock_planned`/`mock_sent`.
- Прайс: 32 позиции (24 уникальных кода) из `Прайс 14.09.2026.doc`, не менять цены. Онлайн-запись — только консультации; процедуры — через администратора/телефон.
- График: пн–пт 10:00–19:00, сб 10:00–16:00, вс закрыто; обед 13:00–13:15 (внутренняя сетка, на сайте не показываем); первичный приём 30 мин, повторный 20 мин; дети с 1 месяца; горизонт записи 1 месяц.
- Часовой пояс — `Europe/Moscow`. Все даты в API — ISO 8601 с offset, в UI — `дд.мм.гггг`, время `ЧЧ:ММ`.
- UI на русском. Заголовки и тексты — без медицинских обещаний; на страницах услуг — «Имеются противопоказания. Необходима консультация специалиста». На публичных страницах нет слов «демо», «не оферта», «тексты требуют проверки юристом»; только баннер «Сайт в разработке» и закрытый доступ.
- Дизайн: бирюза `#00595f`, синий CTA `#2f6bff`, фон `#f4f6fb`, белые карточки, скругления 20–28 px, мягкие тени, крупная типографика. Шрифт `Onest` (локально, OFL).
- Шапка: логотип слева, меню «Врач / Услуги / Запись / Информация / Контакты», кнопка «Записаться» справа; на мобиле — бургер и заметная кнопка.
- Доступность: версия для слабовидящих (размер шрифта, контраст, интервалы, изображения, шрифт), клавиатурная навигация, alt, контраст ≥ 4.5:1. Рейтинги и отзывы Яндекса не показываем; только Яндекс.Карты. На главной одно фото врача — в нижнем блоке, не в hero.
- Демо закрыто от индексации: `noindex, nofollow`, `robots.txt` disallow all, без Яндекс.Метрики.
- Каждый task заканчивается зелёными тестами и коммитом. Секреты — только в `.env` (не коммитится) и env-панелях Vercel/Render.
- **Деплой запрещён до локальной проверки пользователем.** Сначала локальный web+api, пользователь тестирует; только после фразы «всё супер, деплой на сервер» разрешены Vercel/Render/Neon и `--prod`.

## Review Focus

1. **Обход gate.** Любой маршрут, кроме `/gate`, статики и `/api/gate`, должен редиректить на gate; прямой вызов FastAPI без `X-Internal-Token` должен возвращать 401.
2. **Двойная запись.** Два одновременных запроса на один слот не должны создать две записи; проверяется транзакцией и уникальным индексом.
3. **Дети младше 1 года и невалидный телефон.** Форма и API должны отклонять дату рождения < 1 года и телефон не в формате `+7XXXXXXXXXX`.
4. **Уведомления не отправляются.** При `NOTIFICATIONS_ENABLED=false` не должно быть ни одного сетевого вызова; в журнале только mock-статусы.
5. **Админка не равна gate.** Пароль сайта открывает сайт, но не админку; админ-маршруты требуют JWT и роль.
6. **Границы дат и обед.** Слоты не пересекают 13:00–13:15, не выходят за пределы дня, не появляются в прошлом и за горизонтом 1 месяц.
7. **Цена и длительность.** Взрослый/ребёнок и первичный/повторный дают правильную цену и длительность; это проверяется в API и UI.

---

## File Structure

```text
doctor-lor-13.12.2026/
  api/
    app/
      main.py                 # FastAPI app, CORS off, internal token middleware
      config.py               # pydantic-settings, env
      db.py                   # engine, SessionLocal, Base
      models.py               # SQLAlchemy models
      schemas.py              # Pydantic request/response
      security.py             # argon2, JWT, internal token
      deps.py                 # get_db, require_internal, require_admin
      slots.py                # генерация доступных слотов
      notifications.py        # mock-журнал, feature flag
      seed.py                 # доктор, услуги, расписание, админ, контент
      routers/
        health.py
        public.py             # doctor, services, content, slots, booking, survey
        admin_auth.py         # login, me
        admin.py              # appointments, schedule, services, content, users, audit
        internal.py           # rate-limit attempts
    alembic/
      env.py
      versions/
    alembic.ini
    requirements.txt
    tests/
      conftest.py
      test_health.py
      test_slots.py
      test_booking.py
      test_auth.py
      test_admin.py
    Dockerfile
  web/
    app/
      layout.tsx
      globals.css
      gate/page.tsx
      (site)/layout.tsx
      (site)/page.tsx
      (site)/vrach/page.tsx
      (site)/uslugi/page.tsx
      (site)/zapis/page.tsx
      (site)/informaciya/page.tsx
      (site)/informaciya/[slug]/page.tsx
      (site)/kontakty/page.tsx
      (site)/karta-sajta/page.tsx
      (site)/poisk/page.tsx
      admin/login/page.tsx
      admin/(panel)/layout.tsx
      admin/(panel)/page.tsx
      admin/(panel)/calendar/page.tsx
      admin/(panel)/appointments/page.tsx
      admin/(panel)/schedule/page.tsx
      admin/(panel)/services/page.tsx
      admin/(panel)/content/page.tsx
      admin/(panel)/notifications/page.tsx
      admin/(panel)/users/page.tsx
      admin/(panel)/audit/page.tsx
      api/gate/route.ts
      api/auth/login/route.ts
      api/auth/logout/route.ts
      api/public/[...path]/route.ts
      api/admin/[...path]/route.ts
    components/
      site-header.tsx
      site-footer.tsx
      dev-banner.tsx
      accessibility-panel.tsx
      booking-form.tsx
      admin-nav.tsx
      ui/*
    lib/
      api.ts                  # server-side fetch с internal token
      auth.ts                 # admin JWT cookie
      gate.ts                 # подпись/проверка demo cookie
      content.ts              # статический контент/страницы
      validation.ts
    public/
      images/logo.png
      images/doctor.webp
      favicon.ico
      fonts/Onest-*.woff2
    middleware.ts
    next.config.ts
    package.json
    tsconfig.json
    postcss.config.mjs
    Dockerfile
  docker-compose.yml
  .env.example
  .gitignore
  Makefile
  README.md
  render.yaml
  docs/
    ARCHITECTURE.md
    API.md
    DEPLOY.md
    REVIEW.md
```

---

## Task 1: Репозиторий и локальное окружение

**Files:**
- Create: `.gitignore`, `.env.example`, `docker-compose.yml`, `Makefile`, `README.md`
- Create: `api/requirements.txt`, `api/Dockerfile`
- Create: `web/package.json` (позже заменится `create-next-app`)

**Interfaces:**
- Produces: `make dev`, `make down`, `make test`, `make migrate`, `make seed`; Postgres на `localhost:5432`.

- [ ] **Step 1: Инициализировать git и базовые файлы**

```bash
cd /home/vlad/doctor-lor-13.12.2026
git init
```

`.gitignore`: `node_modules/`, `.next/`, `.env`, `.env.local`, `__pycache__/`, `.venv/`, `*.pyc`, `.pytest_cache/`, `test-results/`, `playwright-report/`, `dist/`.

`.env.example`: `APP_ENV`, `DATABASE_URL`, `API_INTERNAL_TOKEN`, `JWT_SECRET`, `DEMO_PASSWORD`, `DEMO_SESSION_SECRET`, `DEMO_ADMIN_USERNAME=lyzlov`, `DEMO_ADMIN_PASSWORD`, `API_BASE_URL`, `NEXT_PUBLIC_SITE_URL`. Локально `APP_ENV=development`, на Render `APP_ENV=production`.

- [ ] **Step 2: Поднять локальный Postgres**

`docker-compose.yml` — сервис `db` (`postgres:16-alpine`), порт `5432`, volume, healthcheck. `make dev` → `docker compose up -d db`; `make down` → `docker compose down`.

- [ ] **Step 3: Проверить**

Run: `docker compose config` → без ошибок; `docker compose up -d db && docker compose ps` → `healthy`.
Commit: `chore: bootstrap repo and local postgres`.

---

## Task 2: API-фундамент, модели и seed

**Files:**
- Create: `api/app/config.py`, `api/app/db.py`, `api/app/models.py`, `api/app/main.py`, `api/app/seed.py`
- Create: `api/alembic.ini`, `api/alembic/env.py`, `api/alembic/versions/0001_initial.py`
- Create: `api/tests/conftest.py`, `api/tests/test_health.py`

**Interfaces:**
- `Settings` читает env; `get_db()` отдаёт сессию; `Base` — декларативная база.
- Модели: `AdminUser`, `Doctor`, `ServiceCategory`, `Service`, `ScheduleTemplate`, `ScheduleException`, `Appointment`, `ConsentLog`, `NotificationLog`, `SiteContent`, `AuditLog`, `LoginAttempt`.
- `GET /health` → `{"status":"ok","db":"ok"}`.

- [ ] **Step 1: Написать падающий тест health**

```python
def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
```

Run: `pytest tests/test_health.py -v` → FAIL (app отсутствует).

- [ ] **Step 2: Реализовать config/db/models/main**

`config.py` — `pydantic-settings`, `database_url`, `api_internal_token`, `jwt_secret`, `demo_admin_username`, `demo_admin_password`, `notifications_enabled=false`, `timezone="Europe/Moscow"`.
`db.py` — `create_engine(settings.database_url, pool_pre_ping=True)`, `SessionLocal`, `Base`.
`models.py` — поля из раздела «Данные» ниже; `Appointment` с partial unique index `(doctor_id, start_at) WHERE status <> 'cancelled'`, `public_id` UUID, `status` enum; `Service` с `slug` и `seed_managed`.
`main.py` — FastAPI, `/health`, подключение роутеров позже.

- [ ] **Step 3: Alembic и seed**

`alembic revision --autogenerate -m "initial"`; `alembic upgrade head`.
`DEMO_ADMIN_PASSWORD=... python -m app.seed` — создаёт доктора, 32 позиции прайса (24 кода), расписание пн–сб, админа `lyzlov` с argon2-хешем из env, контент главной. Без `DEMO_ADMIN_PASSWORD` seed падает; фиксированного пароля в коде нет.

- [ ] **Step 4: Проверить**

Run: `pytest tests/test_health.py -v` → PASS; `alembic upgrade head` → OK; `python -m app.seed` → `seeded`.
Commit: `feat(api): add models, migrations and seed`.

### Данные (ключевые поля)

| Модель | Поля |
|---|---|
| `AdminUser` | id, username unique, password_hash, role (`owner`/`admin`), is_active, created_at |
| `Doctor` | id, full_name, slug, position, bio, education, experience, photo_url, is_active |
| `ServiceCategory` | id, name, slug, sort_order |
| `Service` | id, category_id, code, slug unique, name, price, duration_min, is_bookable_online, is_active, seed_managed, sort_order |
| `ScheduleTemplate` | id, weekday 0–6, start_time, end_time, lunch_start, lunch_end, is_active |
| `ScheduleException` | id, date, start_time, end_time, is_closed, reason |
| `Appointment` | id, public_id, doctor_id, service_id, patient_name, patient_phone, patient_email, patient_type (`adult`/`child`), patient_birth_date, guardian_name, is_first_visit, start_at, end_at, status, source, created_at, updated_at |
| `ConsentLog` | id, appointment_id, consent_type (`pd`/`reminders`), document_version, accepted_at, ip_hash, user_agent |
| `NotificationLog` | id, appointment_id, channel (`sms`/`email`/`max`), kind (`confirmation`/`reminder_24h`/`reminder_1h`), status (`mock_planned`/`mock_sent`/`skipped`), scheduled_at, payload_preview, created_at |
| `SiteContent` | key unique, value JSONB, updated_at |
| `AuditLog` | id, admin_id, action, entity, entity_id, payload JSONB, created_at |
| `LoginAttempt` | id, ip_hash, kind (`gate`/`admin`), success, created_at, index on (ip_hash, kind, created_at) |

---

## Task 3: Движок слотов

**Files:**
- Create: `api/app/slots.py`
- Create: `api/tests/test_slots.py`

**Interfaces:**
- `generate_slots(date: date, service: Service, template: list[ScheduleTemplate], exceptions: list[ScheduleException], appointments: list[Appointment], now: datetime) -> list[datetime]`.
- Возвращает начала слотов в `Europe/Moscow`, без пересечений, с шагом 10 минут, с учётом обеда, закрытых дней и горизонта.

- [ ] **Step 1: Написать тесты**

```python
def test_lunch_is_blocked(...):
    slots = generate_slots(date(2026, 12, 15), service_30, ..., now=...)
    assert datetime(2026,12,15,13,0,tzinfo=MSK) not in slots
    assert datetime(2026,12,15,12,30,tzinfo=MSK) in slots

def test_slot_does_not_overlap_existing(...):
    ...
    assert appointment_start not in slots

def test_past_and_horizon_are_blocked(...):
    ...

def test_repeat_20_min_fits_before_lunch(...):
    ...
```

Run: `pytest tests/test_slots.py -v` → FAIL.

- [ ] **Step 2: Реализовать**

Открытие/закрытие из шаблона дня; исключения переопределяют день; обед всегда вычитается; старт от `open` до `close - duration` с шагом 10 мин; фильтр `start >= now + 2h`; `start <= now + 30 days`; проверка пересечения с существующими `Appointment` (не `cancelled`).

- [ ] **Step 3: Проверить**

Run: `pytest tests/test_slots.py -v` → PASS.
Commit: `feat(api): add slot availability engine`.

---

## Task 4: Публичный API записи, согласия, mock-уведомления

**Files:**
- Create: `api/app/schemas.py`, `api/app/routers/public.py`, `api/app/notifications.py`
- Create: `api/tests/test_booking.py`

**Interfaces:**
- `GET /public/slots?date=YYYY-MM-DD&service_id=int` → `{"slots":["2026-12-15T10:00:00+03:00", ...]}`
- `POST /public/appointments` body: `service_id`, `patient_name`, `patient_phone`, `patient_email?`, `patient_type`, `patient_birth_date?`, `guardian_name?`, `is_first_visit`, `start_at`, `consents: {pd: true, reminders: bool}` → 201 `{public_id, start_at, end_at, price, service_name}`.
- `GET /public/appointments/{public_id}` → детали для confirmation.
- `POST /public/appointments/{public_id}/cancel` body `{token}` → 200.
- Все публичные роуты требуют `X-Internal-Token`.

- [ ] **Step 1: Тесты**

```python
def test_booking_requires_consent(client, seeded):
    r = client.post("/public/appointments", json=payload_without_pd_consent, headers=internal)
    assert r.status_code == 422

def test_booking_rejects_double_booking(client, seeded):
    first = book(...); second = book(...)
    assert second.status_code == 409

def test_child_under_one_is_rejected(client, seeded):
    ...

def test_price_adult_first_is_1500(client, seeded):
    ...
```

Run: `pytest tests/test_booking.py -v` → FAIL.

- [ ] **Step 2: Реализовать**

Валидация: телефон `+7` + 10 цифр; ребёнок — не младше 1 месяца; `is_first_visit` влияет на цену и длительность; слот проверяется через `generate_slots`; транзакция + partial unique index `(doctor_id, start_at) WHERE status <> 'cancelled'`; при `IntegrityError` → 409. Пересекающиеся старты (10:00 и 10:10) сериализуются блокировкой на день/врача; в демо — process-local lock, в проде — DB lock/advisory lock. `ConsentLog` для `pd` и `reminders`. `NotificationLog`: confirmation + reminder_24h + reminder_1h со статусом `mock_planned`, если `NOTIFICATIONS_ENABLED=false`; никаких сетевых вызовов.

- [ ] **Step 3: Проверить**

Run: `pytest tests/test_booking.py -v` → PASS; `grep -R "requests\|httpx\|sms" api/app/notifications.py` → только mock.
Commit: `feat(api): add booking, consents and mock notifications`.

---

## Task 5: Админ-аутентификация и rate limit

**Files:**
- Create: `api/app/security.py`, `api/app/deps.py`, `api/app/routers/admin_auth.py`, `api/app/routers/internal.py`
- Create: `api/tests/test_auth.py`

**Interfaces:**
- `POST /admin/login` `{username, password}` → `{access_token, user:{id, username, role}}`; JWT 8 ч.
- `GET /admin/me` с `Authorization: Bearer` → user.
- `POST /internal/attempts` `{ip_hash, kind, success}` → `{allowed: bool}`; блок после 5 неудач за 10 минут.
- `require_admin(role: str | None)` — зависимость.

- [ ] **Step 1: Тесты**

```python
def test_login_ok(client, seeded): ...
def test_wrong_password_is_401(client, seeded): ...
def test_rate_limit_blocks_after_five_failures(client, seeded): ...
def test_admin_route_requires_token(client): ...
def test_admin_role_is_enforced(client, seeded): ...
```

Run: `pytest tests/test_auth.py -v` → FAIL.

- [ ] **Step 2: Реализовать**

argon2 через `pwdlib`; JWT `HS256`; `LoginAttempt` для gate и admin; `require_internal` проверяет `X-Internal-Token` константным сравнением; ошибки не раскрывают, существует ли пользователь.

- [ ] **Step 3: Проверить**

Run: `pytest tests/test_auth.py -v` → PASS.
Commit: `feat(api): add admin auth, jwt and rate limiting`.

---

## Task 6: Админ-API

**Files:**
- Create: `api/app/routers/admin.py`
- Create: `api/tests/test_admin.py`

**Interfaces:**
- `GET /admin/dashboard` → counts today/week, upcoming, cancellations.
- `GET /admin/appointments?date_from&date_to` → list.
- `POST /admin/appointments` → manual booking (same validation as public).
- `PATCH /admin/appointments/{id}` → `{status?, start_at?}`.
- `GET/PUT /admin/schedule/template`; `GET/POST/DELETE /admin/schedule/exceptions`.
- `GET/POST/PATCH/DELETE /admin/services`.
- `GET/PUT /admin/content/{key}`.
- `GET /admin/notifications`, `GET /admin/audit`.
- `GET/POST /admin/users` (owner only).

- [ ] **Step 1: Тесты**

```python
def test_appointments_require_admin_token(client): ...
def test_admin_can_block_slot(client, seeded): ...
def test_admin_can_change_service_price(client, seeded): ...
def test_non_owner_cannot_create_user(client, seeded): ...
def test_audit_log_written_on_service_change(client, seeded): ...
```

Run: `pytest tests/test_admin.py -v` → FAIL.

- [ ] **Step 2: Реализовать CRUD + аудит**

Каждое изменение пишет `AuditLog` (admin_id, action, entity, entity_id, payload без PII). Валидация цен > 0, длительности 10–120, время в пределах дня.

- [ ] **Step 3: Проверить**

Run: `pytest tests/test_admin.py -v` → PASS.
Commit: `feat(api): add admin management api`.

---

## Task 7: Web-фундамент, дизайн-токены и gate

**Files:**
- Create: `web/` через `npx create-next-app@latest web --ts --tailwind --eslint --app --src-dir=false --import-alias="@/*"`
- Create: `web/middleware.ts`, `web/app/gate/page.tsx`, `web/app/api/gate/route.ts`
- Create: `web/lib/gate.ts`, `web/components/dev-banner.tsx`, `web/app/globals.css`
- Create: `web/public/images/logo.png`, `web/public/images/doctor.webp`, `web/public/fonts/Onest-*.woff2`

**Interfaces:**
- Cookie `demo_access` — HMAC-подпись `DEMO_SESSION_SECRET`, HttpOnly, SameSite=Lax, Secure, без `Max-Age` (до закрытия браузера).
- `POST /api/gate` `{password}` → 200 + Set-Cookie или 401; rate limit через `POST /internal/attempts`.
- Middleware: если нет валидной cookie и путь не `/gate`, `/api/gate`, `/_next`, `/favicon.ico`, `/robots.txt` → redirect `/gate`.

- [ ] **Step 1: Создать Next.js и дизайн-токены**

`globals.css`: CSS variables `--brand: #00595f`, `--accent: #2f6bff`, `--bg: #f4f6fb`, `--ink: #171a22`, `--muted: #5b6475`, `--card: #ffffff`, radii 20/28, shadow. Подключить `Onest` через `next/font/local`.

- [ ] **Step 2: Gate-страница**

Текст: «Сайт в разработке», «Демо-версия для проверки», поле пароля `type=password`, `inputMode="numeric"`, `pattern="[0-9]*"`, `autoComplete="off"`, кнопка «Войти». На мобиле открывается цифровая клавиатура; на десктопе — обычный ввод. Ошибка: «Неверный пароль». Без подсказок и без раскрытия длины.

- [ ] **Step 3: Middleware и cookie**

`gate.ts`: `signGateToken()`, `verifyGateToken()` через `crypto.createHmac("sha256", secret)`. Route handler сравнивает пароль константным `timingSafeEqual`; при успехе ставит cookie. Middleware проверяет подпись и срок (8 ч, даже если cookie сессионная).

- [ ] **Step 4: Тесты**

Playwright: `gate.spec.ts` — без cookie `/` → `/gate`; неверный пароль → ошибка; верный → `/`; после перезагрузки в той же сессии доступ есть; после очистки cookie снова gate. `expect(page.locator('input[type=password]')).toHaveAttribute('inputmode','numeric')`.

Run: `npm run test:e2e -- gate.spec.ts` → PASS после реализации.
Commit: `feat(web): add password gate and design tokens`.

---

## Task 8: Публичные страницы

**Files:**
- Create: `web/app/(site)/layout.tsx`, `page.tsx`, `vrach/page.tsx`, `uslugi/page.tsx`, `kontakty/page.tsx`, `informaciya/page.tsx`, `informaciya/[slug]/page.tsx`, `karta-sajta/page.tsx`, `poisk/page.tsx`
- Create: `web/components/site-header.tsx`, `site-footer.tsx`, `accessibility-panel.tsx`
- Create: `web/lib/content.ts`, `web/lib/api.ts`

**Interfaces:**
- `getDoctor()`, `getServices()`, `getContent(key)` через `apiFetch` с `X-Internal-Token`.
- Статический контент страниц: `/`, `/vrach`, `/uslugi`, `/informaciya`, `/kontakty`, `/karta-sajta`, `/poisk`; юридические slug: `politika`, `soglasie`, `dogovor`, `pravila`, `licenziya`, `nadzor`, `strahovye`, `vakansii`, `standarty`.

- [ ] **Step 1: Layout и шапка**

Header: логотип, nav, CTA. Mobile: бургер, CTA видна. Footer: адрес, телефоны, email, режим, ссылки на политику/согласие, «Имеются противопоказания…», «Демо-версия». `dev-banner`: «Сайт в разработке. Демо-версия для проверки».

- [ ] **Step 2: Главная**

Hero без фото, текстовый: заголовок «ЛОР-клиника в Переславле-Залесском», подзаголовок, CTA «Записаться» и «Позвонить», факты (стаж с 2003, клиника с 2011, дети с 1 месяца). Блоки: о клинике, врач с единственным фото, услуги/цены (6 популярных + ссылка), преимущества, запись, контакты/Яндекс.Карты, юридическая информация. Рейтинги и отзывы Яндекса не показываем.

- [ ] **Step 3: Врач, услуги, контакты, информация**

`/vrach`: фото, факты (ЯГМА 2003, ординатура 2003–2005, Переславская ЦРБ 2005–2012, клиника с 2011), специализация, часы, CTA. Не выдумывать сертификаты; если данных нет — блок «Документы об образовании и аккредитации уточняются».
`/uslugi`: 32 позиции (24 кода), группы, цены, поиск/фильтр, кнопка «Записаться» для консультаций, «Уточнить по телефону» для процедур.
`/kontakty`: адрес, телефоны, email, режим, карта-ссылка на Яндекс, маршрут.
`/informaciya`: хаб с обязательными сведениями; отдельные страницы политики, согласия, договора, правил, лицензии, надзора, страховых, вакансий, стандартов.

- [ ] **Step 4: Поиск, карта сайта, доступность**

`/poisk?q=` — поиск по услугам и страницам; `/karta-sajta` — список ссылок. `accessibility-panel`: кнопка «Для слабовидящих», настройки шрифта/контраста/интервалов/изображений, сохранение в `localStorage`.

- [ ] **Step 5: Проверить**

Run: `npm run build` → OK; Playwright: главная содержит «Записаться», страница врача — «ЯГМА», услуги — 32 позиции, контакты — телефон, `noindex` в meta.
Commit: `feat(web): add public pages and accessibility panel`.

---

## Task 9: UI записи

**Files:**
- Create: `web/app/(site)/zapis/page.tsx`, `web/components/booking-form.tsx`
- Create: `web/app/api/public/[...path]/route.ts`

**Interfaces:**
- `GET /api/public/slots?date&service_id` → proxy to API.
- `POST /api/public/appointments` → proxy to API.
- UI: шаг 1 «Кто пациент» (взрослый/ребёнок), шаг 2 «Первичный/повторный», шаг 3 дата и время, шаг 4 данные, шаг 5 согласия, шаг 6 подтверждение.

- [ ] **Step 1: Форма**

Взрослый: ФИО, телефон, email (опц.). Ребёнок: ФИО ребёнка, дата рождения (не младше 1 года), ФИО законного представителя. Чекбоксы: согласие на обработку ПД (обязательный, не отмечен), напоминания (опционально). Ссылки на политику и согласие. Кнопка «Записаться» disabled до валидности.

- [ ] **Step 2: Календарь и слоты**

Показывать 30 дней; закрытые дни и прошедшие — disabled; при выборе дня запросить слоты; пусто → «Нет свободного времени, позвоните». Обед и занятые слоты не показывать. Время в `Europe/Moscow`.

- [ ] **Step 3: Подтверждение**

После успеха: «Вы записаны», дата/время, услуга, цена, адрес, телефон, кнопка «Добавить в календарь» (`.ics` можно позже), «Записаться ещё». Показывать «Демо: уведомления не отправляются».

- [ ] **Step 4: Тесты**

Playwright: `booking.spec.ts` — успешная запись взрослого; запись ребёнка; отказ при отсутствии согласия; отказ при дате рождения < 1 года; повторная запись на тот же слот → 409 и сообщение. `pytest` уже покрывает API.

Run: `npm run test:e2e -- booking.spec.ts` → PASS.
Commit: `feat(web): add booking flow`.

---

## Task 10: Админ-UI

**Files:**
- Create: `web/app/admin/login/page.tsx`, `web/app/admin/(panel)/layout.tsx`, `page.tsx`, `calendar/page.tsx`, `appointments/page.tsx`, `schedule/page.tsx`, `services/page.tsx`, `content/page.tsx`, `notifications/page.tsx`, `users/page.tsx`, `audit/page.tsx`
- Create: `web/components/admin-nav.tsx`, `web/app/api/auth/login/route.ts`, `logout/route.ts`, `web/app/api/admin/[...path]/route.ts`, `web/lib/auth.ts`

**Interfaces:**
- Login: `lyzlov` + `DEMO_ADMIN_PASSWORD`; API `/admin/login`; JWT в HttpOnly cookie `admin_token`.
- Admin proxy: читает `admin_token`, добавляет `Authorization: Bearer`, проксирует в API; при 401 → redirect `/admin/login`.
- Роли: owner — всё; admin — записи/расписание/услуги/контент, без пользователей.

- [ ] **Step 1: Логин и layout**

Страница логина с полями; ошибка «Неверный логин или пароль»; ссылка «На сайт». Layout: боковое меню, имя пользователя, «Выйти», мобильное меню. Gate уже стоит перед всем сайтом, но админка требует второй вход.

- [ ] **Step 2: Dashboard и календарь**

Dashboard: записи сегодня/неделя, ближайшие, отмены, загрузка. Календарь: день/неделя, слоты, записи, кнопка «Заблокировать время», «Добавить запись». На мобиле — список.

- [ ] **Step 3: Записи, расписание, услуги, контент**

Записи: фильтр по дате/статусу, смена статуса, перенос, отмена. Расписание: шаблон по дням, обед, исключения/отпуск. Услуги: CRUD, цена, длительность, онлайн-доступность. Контент: hero, о клинике, врач, контакты; сохранить/предпросмотр. Уведомления: журнал mock. Пользователи/аудит: только owner.

- [ ] **Step 4: Тесты**

Playwright: `admin.spec.ts` — gate → `/admin/login`; неверный пароль; верный → dashboard; создать запись; заблокировать слот; изменить цену; выйти; после выхода `/admin` → login. `pytest` покрывает API.

Run: `npm run test:e2e -- admin.spec.ts` → PASS.
Commit: `feat(web): add admin panel`.

---

## Task 11: Безопасность, noindex и доступность

**Files:**
- Modify: `web/middleware.ts`, `web/next.config.ts`, `web/app/layout.tsx`, `web/app/robots.ts`
- Modify: `api/app/main.py`, `api/app/security.py`
- Create: `web/tests/security.spec.ts`, `web/tests/a11y.spec.ts`

**Interfaces:**
- Security headers: CSP, X-Frame-Options DENY, X-Content-Type-Options nosniff, Referrer-Policy, Permissions-Policy.
- `robots.txt` disallow all; meta `noindex, nofollow`; no analytics scripts.
- API rejects requests without internal token/JWT; CORS not open.

- [ ] **Step 1: Проверить обход gate**

Тесты: `/admin`, `/api/public/slots`, `/zapis`, `/` без cookie → `/gate`; прямой `GET http://api/...` без токена → 401; `/health` доступен только с токеном? Оставить `/health` публичным, но без данных.

- [ ] **Step 2: Заголовки и noindex**

`next.config.ts` headers; `robots.ts`; `layout.tsx` metadata `robots: { index:false, follow:false }`. Убедиться, что в HTML нет `DEMO_PASSWORD`, `JWT_SECRET`, `API_INTERNAL_TOKEN`.

- [ ] **Step 3: Доступность**

Playwright + axe-core: главная, запись, админ-логин. Контраст, labels, focus, alt. Клавиатурный сценарий: gate → главная → запись → форма.

Run: `npm run test:e2e -- security.spec.ts a11y.spec.ts` → PASS; `grep -R "DEMO_PASSWORD" web/.next` → пусто.
Commit: `fix: harden gate, headers and accessibility`.

---

## Task 12: Деплой и передача

> **СТОП-ГЕЙТ:** не выполнять шаги 2–3 (GitHub push, Render, Vercel) до локальной проверки пользователем и его явной фразы «всё супер, деплой на сервер». Шаг 1 (локальный запуск) и шаг 4 (документация) можно делать до деплоя.

**Files:**
- Create: `render.yaml`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/DEPLOY.md`, `docs/REVIEW.md`
- Create: `.github/workflows/ci.yml`
- Modify: `README.md`

**Interfaces:**
- Vercel: root `web`, env `DEMO_PASSWORD`, `DEMO_SESSION_SECRET`, `API_BASE_URL`, `API_INTERNAL_TOKEN`, `NEXT_PUBLIC_SITE_URL`.
- Render: root `api`, env `APP_ENV=production`, `DATABASE_URL`, `API_INTERNAL_TOKEN`, `JWT_SECRET`, `DEMO_ADMIN_USERNAME`, `DEMO_ADMIN_PASSWORD` (для seed), `NOTIFICATIONS_ENABLED=false`, `PYTHON_VERSION=3.12`.
- Neon: Postgres, pooled connection string.

- [ ] **Step 1: Локальная проверка**

`docker compose up -d db`; `alembic upgrade head`; `python -m app.seed`; `uvicorn app.main:app --reload`; `npm run dev`; пройти gate → запись → админку.

- [ ] **Step 2: GitHub**

`gh repo create doctor-lor-demo --private --source=. --remote=origin --push` (после подтверждения имени). CI: lint, typecheck, pytest, Playwright.

- [ ] **Step 3: Neon / Render / Vercel**

Neon: создать проект, скопировать `DATABASE_URL` в Render. Render: New Blueprint → `render.yaml`; дождаться деплоя; выполнить `alembic upgrade head` и `python -m app.seed` (Render Shell или one-off job). Vercel: Import Git Repository → root `web`; env; Deploy. Проверить `https://<project>.vercel.app/gate`.

- [ ] **Step 4: Документация для ИТ-специалиста**

`docs/REVIEW.md`: что это, как открыть, пароль (не в git — передать отдельно), сценарии проверки, известные ограничения, почему Vercel/Neon не для прода, где смотреть код, как запустить локально, как проверить безопасность. `docs/ARCHITECTURE.md`: схема, поток запроса, БД, auth, gate. `docs/API.md`: endpoints и схемы. `docs/DEPLOY.md`: пошагово Vercel/Render/Neon, env, миграции, seed, откат.

- [ ] **Step 5: Финальная проверка**

- Gate: без пароля не пускает; неверный → ошибка; верный → сайт; новая сессия → снова пароль.
- Запись: взрослый/ребёнок, первичный/повторный, цена, слот, согласие, подтверждение; повторный слот → 409.
- Админка: вход `lyzlov`, dashboard, запись, блокировка, цена, mock-журнал, выход.
- Уведомления: в журнале `mock_planned`, реальных SMS/email нет.
- Noindex: `robots.txt` disallow, meta noindex.
- Мобильный: цифровая клавиатура, шапка, запись.
- Документация: `docs/REVIEW.md` читается без кода.

Commit: `docs: add deployment and review guide`.

---

## Что НЕ входит

- Реальные SMS, email, MAX, Telegram.
- Реальные персональные данные пациентов.
- Онлайн-оплата, чеки, эквайринг.
- Продакшен-хостинг в РФ и полноценное соответствие 152-ФЗ/118н/ПП 659.
- Полноценная CMS/конструктор страниц; редактируются ключевые блоки.
- Загрузка фото через админку; изображения статичные.
- Телемедицина, несколько врачей, филиалы, 1С/МИС/ЕГИСЗ, английский, мобильное приложение.
- Юридическая экспертиза текстов; тексты — черновики для демо.

## Допущения

| # | Допущение | Если не так |
|---|---|---|
| 1 | Онлайн-запись только на консультации; процедуры — через администратора | Добавить длительности и правила для 32 позиций, расширить UI и API |
| 2 | Буфер между приёмами 0 минут; шаг сетки 10 минут | Изменить `generate_slots` и тесты |
| 3 | Отсечка записи — 2 часа до приёма | Изменить конфиг и тесты |
| 4 | Пароль сайта и админа совпадают для демо | Развести пароли и сменить оба |
| 4a | Seed — источник демо-данных; он деактивирует только `seed_managed` услуги, созданные им самим | Админские услуги не трогаются; при необходимости добавить `seed_managed` в CRUD |
| 5 | Данные врача ограничены фактами из опросника; аккредитация «уточняется» | Добавить точные данные и сертификаты |
| 6 | Фото клиники нет; используем портрет, логотип и абстрактную графику | Добавить фото и пересобрать блоки |
| 7 | Neon/Render будут созданы; локально — Docker Postgres | До создания аккаунтов работаем локально |
| 8 | Next.js 16 / React 19 / Tailwind 4; Python 3.12 на Render | Зафиксировать версии, если деплой не поддержит |

## Риски

| Риск | Вероятность | Чем ловим |
|---|---|---|
| Обход gate через API | Средняя | Internal token, тест прямого вызова API |
| Двойная запись при гонке | Средняя | Уникальный индекс, транзакция, тест |
| Слоты пересекают обед/границы дня | Высокая | Тесты `test_slots.py` |
| Утечка пароля в git/бандл | Средняя | env, `.gitignore`, `grep` по `.next`, тест |
| Vercel/Render cold start | Высокая | Сообщение в `REVIEW.md`, не считается багом |
| Реальные ПДн в демо | Средняя | Только seed-данные, предупреждение на gate и в docs |
| Юридические тексты устарели | Высокая | Пометка «демо», список для юриста |
| Neon/Render free tier засыпает | Высокая | Первый запрос медленный; описано в `REVIEW.md` |

## Финальная проверка (целиком)

```bash
# локально
docker compose up -d db
cd api && alembic upgrade head && python -m app.seed && uvicorn app.main:app --reload
cd web && npm run dev
# открыть http://localhost:3000/gate → пароль → сайт
# запись → админка → журнал уведомлений
pytest api/tests -q
npm run test:e2e --prefix web
```

Ожидаемо: тесты зелёные, gate не пускает без пароля, запись создаётся, повторный слот даёт 409, в журнале только mock, админка требует отдельный вход.

## Если что-то пошло не так

- **Neon недоступен / нет аккаунта:** работать на локальном Postgres; деплой отложить, код не менять.
- **Render free tier не стартует:** проверить `PYTHON_VERSION=3.12`, `DATABASE_URL`, `alembic upgrade head`; при необходимости перейти на Railway.
- **Vercel не собирает монорепо:** root directory `web`, install command `npm install`, build `npm run build`; проверить, что `package.json` внутри `web`.
- **Gate пускает без пароля:** проверить middleware matcher, подпись cookie, `DEMO_SESSION_SECRET`; не отключать gate ради отладки.
- **Двойная запись:** проверить уникальный индекс и транзакцию; не «лечить» только UI.
- **Пароль попал в git:** удалить из истории, сменить `DEMO_PASSWORD` и `DEMO_ADMIN_PASSWORD`, перевыпустить cookie secret.
