# Архитектура демо

## Компоненты

```text
Браузер
  │ HTTPS
  ▼
Vercel / web (Next.js 16, React 19)
  ├─ proxy.ts — парольный gate на все маршруты (webhook Telegram исключён)
  ├─ (site) — публичные страницы (SSR/SSG), /zapis со слотами all_slots
  ├─ admin — админ-UI (календарь, записи, уведомления, услуги, контент, пользователи, аудит)
  ├─ /api/gate — проверка пароля, HttpOnly cookie
  ├─ /api/public/* — прокси в FastAPI (слоты, запись, Telegram deep-link)
  ├─ /api/admin/* — прокси админки (JWT)
  └─ /api/telegram/webhook — прокси апдейтов Telegram в FastAPI (проверка секрета там)
        │ server-side fetch, X-Internal-Token
        ▼
Render / api (FastAPI)
  ├─ /health
  ├─ /public/* — слоты (slots + all_slots + day_closed), запись, согласия, Telegram-привязка
  ├─ /admin/* — JWT, роли, расписание, услуги, контент, журнал, аудит, пользователи
  ├─ /internal/attempts — rate limit для gate/admin
  ├─ /internal/notifications/run — cron-отправка Telegram (X-Cron-Token)
  ├─ /internal/telegram/webhook — /start <token>, /stop (секрет Telegram)
  ├─ notifications.py — планирование и идемпотентная отправка Telegram
  └─ slots.py — сетка слотов, причины недоступности, исключения
        │ SQLAlchemy / psycopg
        ▼
Neon / PostgreSQL
  ├─ admin_users, doctors, services, service_categories, schedule_*
  ├─ appointments, consent_logs, notification_logs, telegram_bindings
  └─ site_contents, audit_logs, login_attempts

Внешний cron (раз в минуту) ──POST /internal/notifications/run (X-Cron-Token)──▶ Render
Telegram Bot API ◀──sendMessage── Render (Telegram-клиент)
Telegram ──webhook──▶ Vercel /api/telegram/webhook ──▶ Render /internal/telegram/webhook
```

## Границы безопасности

1. **Gate.** Пароль сайта проверяется только на сервере. Cookie `demo_access` — HMAC-подпись с `DEMO_SESSION_SECRET`, HttpOnly, SameSite=Lax, Secure на HTTPS, без `Max-Age` (сессия браузера) и с внутренним сроком 8 часов. `/api/telegram/webhook` исключён из gate-matcher, но защищён отдельным секретом Telegram.
2. **API.** FastAPI не доступен из браузера напрямую. Next.js server-side добавляет `X-Internal-Token`; без него публичные и внутренние роуты возвращают 401. Токен не попадает в клиентский бандл.
3. **Админка.** Прямой `/admin` и `/admin/*` отдают 404; вход — только по серверному `ADMIN_ENTRY_PATH` с HMAC-rewrite. Логин проверяет argon2-хеш и выдаёт JWT в HttpOnly cookie `admin_token`. Роли: owner (всё) и admin (записи/расписание/услуги/контент, без пользователей и аудита). API `/api/admin/*` требует `X-Internal-Token` и JWT.
4. **Telegram-привязка.** `POST /public/telegram/link` требует `X-Internal-Token`, `consent=true` и телефон `+7XXXXXXXXXX`; создаёт одноразовый токен (48 hex, TTL 30 минут), в БД хранит только SHA-256. Бот принимает `/start <token>` только в private-чате и `/stop`; `/start` ограничен 1 запросом в 5 секунд на chat_id. Секрет webhook проверяется в FastAPI (`X-Telegram-Bot-Api-Secret-Token`), cron — по `X-Cron-Token`; пустой/неверный секрет → 401 (fail closed).
5. **PII.** В демо только вымышленные данные. Согласия пишутся в `consent_logs` (типы `pd`, `reminders`, `telegram`) с версией документа, временем, IP-хешем и user-agent. В `notification_logs` превью без ФИО/телефона; chat_id в админ-API не отдаётся. В Telegram-сообщении пациенту — имя, услуга, дата/время, цена, адрес и телефон кабинета; в рабочую группу — ФИО, телефон, услуга, дата/время, цена и источник (согласовано Q63). SMS/email/MAX не подключены.
6. **Индексация.** `noindex, nofollow` + `robots.txt` disallow all; аналитики нет.

## Поток записи

1. Пользователь проходит gate, открывает `/zapis`.
2. Форма загружает `/public/services` через server-side прокси `/api/public/*`.
3. Выбирает взрослый/ребёнок и первичный/повторный; UI маппит на один из трёх онлайн-услуг:
   - `consultation-adult-primary` — 1500 ₽, 30 мин;
   - `consultation-child-primary` — 1200 ₽, 30 мин;
   - `consultation-repeat` — 1000 ₽, 20 мин.
4. `GET /public/slots?date&service_id` возвращает `slots` (свободные), `all_slots` (вся 10-минутная сетка рабочего дня с `available` и `reason`: `past`, `cutoff`, `horizon`, `booked`, `exception`, `lunch`) и `day_closed`. Во фронте недоступные слоты показываются disabled с причиной; для закрытого дня — «Кабинет не работает в этот день». Отсечка 2 часа: при 13:00 недоступны 13:00–14:50, 15:00 доступен.
5. Опционально пациент отмечает отдельное согласие Telegram и нажимает «Подключить Telegram» → `POST /public/telegram/link` → открывает deep-link, нажимает Start. Согласие фиксируется в `consent_logs` при записи (`consents.telegram`).
6. `POST /public/appointments` валидирует телефон, возраст ребёнка, согласие, слот; создаёт запись, `ConsentLog` и строки `notification_logs`: всегда `admin_new_booking` для группы, а при `telegram=true` — `confirmation` и напоминания `reminder_24h`/`reminder_1h` (прошедшие reminder'ы сразу `skipped`).
7. Partial unique index `(doctor_id, start_at) WHERE status <> 'cancelled'` + process-local lock защищают от двойной записи в демо.
8. Админ видит запись; отмена освобождает слот и помечает запланированные напоминания `skipped`; перенос сдвигает `scheduled_at` запланированных напоминаний.

## Расписание

- Пн–пт 10:00–19:00, сб 10:00–16:00, вс закрыто.
- Обед берётся из шаблона, только если заданы оба поля `lunch_start`/`lunch_end` (seed: 13:00–13:15).
- Шаг сетки 10 минут; длительность из услуги; буфер 0; встык разрешён.
- Горизонт 30 дней; отсечка 2 часа до приёма.
- Исключения: `is_closed=true` закрывает день; не-закрытое исключение с обоими временами блокирует пересекающиеся интервалы (не меняет часы дня); частично заполненные времена в API отклоняются 422.
- Админ-календарь вычитает обед (если задан), исключения и интервалы активных записей; при загрузке/ошибке данных свободные окна не показываются, чтобы не смешивать даты.

## Уведомления Telegram

- Планирование: `api/app/notifications.py::plan_appointment_notifications()`.
- Отправка: `POST /internal/notifications/run` с `X-Cron-Token` вызывает `dispatch_due_notifications()`. Внешний cron раз в минуту (Render free tier засыпает — внешний триггер будит сервис).
- Идемпотентность: строки `notification_logs` захватываются условным UPDATE (`planned → sending`, `locked_at`, `attempts`); успех → `sent` + `sent_at`/`provider_message_id`; ошибка → retry (`retry_after` для 429 или 60 с) до 3 попыток, затем `failed`; отменённая/неподтверждённая запись, отсутствие chat_id или `/stop` → `skipped`; «зависшие» `sending` старше 10 минут подхватываются.
- Тексты и шаблоны — в `notifications.py`; `payload_preview` без ПДн; ошибки Telegram-клиента чистятся от токена/URL/телефона/имени.
- `TELEGRAM_ENABLED=false` или пустой токен: dispatch возвращает нули, строки остаются `planned`; SMS/email/MAX не отправляются.

## Контент

- Публичные тексты и прайс — в `web/lib/content.ts` (fallback).
- Админка редактирует ключевые блоки через `site_contents` (hero, about, contacts).
- Юридические страницы — статические черновики; перед продом нужен юрист.
- 32 позиции прайса из документа 14.09.2026.

## Деплой

- `web/` → Vercel, root `web`.
- `api/` → Render, root `api`, `APP_ENV=production`.
- БД → Neon, pooled connection string.
- Секреты — только env Vercel/Render и локальный `~/.config/doctor-lor/telegram-bot.env` (chmod 600, вне git).
- Полные шаги, env Telegram, webhook и cron — `docs/DEPLOY.md`.

## Ограничения

- Демо, не продакшен; Vercel/Neon/Render вне РФ; Telegram в РФ может быть недоступен пациенту без VPN/прокси.
- Нет оплаты, SMS/email/MAX, 2FA и полноценного RBAC в демо.
- Нет загрузки фото и полноценной CMS.
- SQLite используется только в тестах; Postgres — на Neon.
- Одноразовая привязка по телефону без подтверждения владения номером — ограничение демо.
