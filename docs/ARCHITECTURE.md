# Архитектура демо

## Компоненты

```text
Браузер
  │ HTTPS
  ▼
Vercel / web (Next.js 16, React 19)
  ├─ proxy.ts — парольный gate на все маршруты
  ├─ (site) — публичные страницы (SSR/SSG)
  ├─ admin — админ-UI и server actions/route handlers
  └─ /api/gate — проверка пароля, HttpOnly cookie
        │ server-side fetch, X-Internal-Token
        ▼
Render / api (FastAPI)
  ├─ /health
  ├─ /public/* — слоты, запись, согласия, mock-уведомления
  ├─ /admin/* — JWT, роли, расписание, услуги, контент, аудит
  ├─ /internal/attempts — rate limit для gate/admin
  └─ slots.py — генерация доступного времени
        │ SQLAlchemy / psycopg
        ▼
Neon / PostgreSQL
  ├─ admin_users, doctors, services, schedule_*
  ├─ appointments, consent_logs, notification_logs
  └─ site_content, audit_logs, login_attempts
```

## Границы безопасности

1. **Gate.** Пароль сайта проверяется только на сервере. Cookie `demo_access` — HMAC-подпись с `DEMO_SESSION_SECRET`, HttpOnly, SameSite=Lax, Secure на HTTPS, без `Max-Age` (сессия браузера) и с внутренним сроком 8 часов.
2. **API.** FastAPI не доступен из браузера напрямую. Next.js server-side добавляет `X-Internal-Token`; без него публичные роуты возвращают 401. Токен не попадает в клиентский бандл.
3. **Админка.** Пароль сайта не даёт доступ к админке. Прямой `/admin` и `/admin/*` отдают 404; вход — только по серверному `ADMIN_ENTRY_PATH` (секретный путь, не публикуется). Next.js переписывает секретный путь на `/admin` с HMAC-маркером. Логин проверяет `lyzlov` + argon2-хеш, выдаёт JWT в HttpOnly cookie `admin_token`. Роли: owner (всё) и admin (записи/расписание/услуги/контент, без пользователей и аудита). API `/api/admin/*` требует `X-Internal-Token` и JWT.
4. **PII.** В демо только вымышленные данные. Согласия пишутся в `consent_logs` с версией документа, временем, IP-хешем и user-agent. Реальные SMS/email/MAX не отправляются.
5. **Индексация.** `noindex, nofollow` + `robots.txt` disallow all; аналитики нет.

## Поток записи

1. Пользователь проходит gate, открывает `/zapis`.
2. Форма загружает `/public/services` через server-side прокси `/api/public/*` (браузер не видит `X-Internal-Token`).
3. Выбирает взрослый/ребёнок и первичный/повторный; UI маппит выбор на один из трёх онлайн-бронируемых `Service`:
   - `consultation-adult-primary` — 1500 ₽, 30 мин;
   - `consultation-child-primary` — 1200 ₽, 30 мин;
   - `consultation-repeat` — 1000 ₽, 20 мин.
4. `GET /public/slots` возвращает свободные старты на дату.
5. `POST /public/appointments` валидирует телефон, возраст ребёнка, согласие, слот; создаёт запись, `ConsentLog` и mock-уведомления.
6. Partial unique index `(doctor_id, start_at) WHERE status <> 'cancelled'` + process-local lock защищают от двойной записи в демо. Для нескольких инстансов в проде нужен DB lock/advisory lock.
7. Админ видит запись в календаре; отмена освобождает слот.

## Расписание

- Пн–пт 10:00–19:00, сб 10:00–16:00, вс закрыто.
- Обед 13:00–13:15.
- Шаг сетки 10 минут; длительность из услуги; буфер 0.
- Горизонт 1 месяц; отсечка 2 часа до приёма.
- Исключения: закрытый день или свой интервал; отпуск/праздники.

## Уведомления

`NOTIFICATIONS_ENABLED=false`. `notifications.py` создаёт записи в `notification_logs`:
- `confirmation` — сразу;
- `reminder_24h` — за 24 часа;
- `reminder_1h` — за 1 час;
- статус `mock_planned` или `mock_sent`.

Реальных сетевых вызовов нет. В проде добавляются адаптеры SMS/email/MAX с идемпотентностью и retry.

## Контент

- Публичные тексты и прайс — в `web/lib/content.ts` (демо).
- Админка редактирует ключевые блоки через `site_content` (hero, about, doctor, contacts).
- Юридические страницы — статические черновики; перед продом нужен юрист.
- 32 позиции прайса (24 уникальных кода) из документа 14.09.2026.

## Деплой

- `web/` → Vercel, root `web`.
- `api/` → Render, root `api`, `APP_ENV=production`.
- БД → Neon, pooled connection string.
- Секреты — только env Vercel/Render; `.env` локально, не в git.
- Полные шаги — `docs/DEPLOY.md`.

## Ограничения

- Демо, не продакшен; Vercel/Neon/Render вне РФ.
- Нет реальных ПДн, оплаты, SMS/email/MAX.
- Нет 2FA и полноценного RBAC в демо.
- Нет загрузки фото и полноценной CMS.
- SQLite используется только в тестах; Postgres — на Neon.
