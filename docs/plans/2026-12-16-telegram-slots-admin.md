# Telegram-уведомления, занятые слоты и свободные окна админки — план

> **For agentic workers:** выполняй задачи по порядку, после каждой — свежий reviewer. Коммиты не делать без явной команды.

**Goal:** добавить реальные Telegram-уведомления (пациенту — подтверждение и напоминания за 24 ч/1 ч при привязке бота; в группу «ДокторЛор» — о новой записи), показывать занятые/недоступные слоты во фронте disabled с причиной и сделать единый корректный расчёт свободных окон/исключений в админке с адаптивной вёрсткой.

**Architecture:** FastAPI на Render владеет планированием, привязкой Telegram, идемпотентной отправкой через Telegram Bot API и защищённым cron-endpoint; Next.js на Vercel принимает webhook Telegram (вне gate, с проверкой секрета в FastAPI) и проксирует публичные запросы. В PostgreSQL добавляются `telegram_bindings` и поля доставки в `notification_logs`; движок слотов отдаёт `slots` (совместимо) + `all_slots` со статусами/причинами и `day_closed`.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic (SQLite/PostgreSQL), Pydantic 2, stdlib urllib для Telegram Bot API, Next.js 16 / React 19 / TypeScript, Tailwind 4, pytest, Vitest, Playwright.

**Spec:** `docs/plans/2026-12-16-telegram-slots-admin-questions.md` (Q1–Q60 + добивка Q61–Q67; ответы от 2026-12-16).

## Global Constraints

- Не коммитить и не печатать секреты; токен бота — только в `~/.config/doctor-lor/telegram-bot.env` и env платформ.
- Все времена в API/БД: хранение UTC, отображение/расчёт — `Europe/Moscow`; формат `ЧЧ:ММ`, дата `ДД.ММ.ГГГГ`, 24 часа.
- Отсечка онлайн-записи: старт не раньше `now + 2 часа`; при 13:00 недоступны 13:00–14:50, доступен 15:00. В UI недоступные слоты — `disabled` с причиной.
- Слоты: сетка 10 минут, длительность из услуги, обед берётся из шаблона (если lunch_start/lunch_end пустые — обеда нет; seed задаёт 13:00–13:15), исключения — блокировка интервала (не переопределение часов дня), встык разрешён, горизонт 30 дней, воскресенье закрыто. Не-закрытое исключение в API должно иметь оба времени или оба None.
- Telegram: пациент получает подтверждение + `reminder_24h`/`reminder_1h` только при `consents.telegram=true` и активной привязке; группа «ДокторЛор» (`TELEGRAM_ADMIN_CHAT_ID=-5309809779`) получает уведомление о новой записи (онлайн и ручная из админки), без отмен/переносов.
- Внешний cron раз в минуту вызывает `POST /internal/notifications/run` с `X-Cron-Token`; webhook Telegram — `POST /api/telegram/webhook` (Vercel) → `POST /internal/telegram/webhook` (FastAPI) с проверкой `X-Telegram-Bot-Api-Secret-Token`. Оба endpoint fail closed.
- Не логировать токен бота, `chat_id`/телефон в открытом виде, ФИО пациента; `payload_preview` без ПДн.
- Старые mock-статусы/enum-значения сохраняются для истории; новые статусы: `planned`, `sending`, `sent`, `failed` (+ `skipped`).
- Правки только по задаче; не трогать пользовательские удаления `docs/REVIEW.md` и `docs/plans/2026-12-14-slot-backward-block-questions.md`.

## Review Focus

1. Слот на границе отсечки: при 13:00 старт 14:50 — `disabled`/`cutoff`, 15:00 — доступен; слоты до 13:00 — `past`.
2. Исключение «Заблокировать время» (12:00–15:00) блокирует слоты с пересечением интервала и в админке, и в публичной записи; «Закрыть весь день» даёт `day_closed=true` и текст «Кабинет не работает в этот день» на `/zapis`.
3. Telegram: повторный запуск cron и рестарт не создают дублей; `attempts`/`retry_after`/`failed` работают; отменённая запись и `/stop` не получают напоминаний.
4. Webhook Telegram доступен без gate-cookie, но без валидного секрета возвращает 401; прямой доступ к cron без `X-Cron-Token` — 401.
5. Утечка ПДн/секретов: в `payload_preview`, логах, ошибках Telegram-клиента и админ-журнале нет ФИО/телефона/токена; сообщение в группу содержит согласованные ФИО/телефон/услугу/время/цену/источник.

---

## 1. Понимание задачи

Три связанных изменения в демо «Доктор ЛОР»: (1) реальные Telegram-уведомления — пациент привязывает Telegram в форме записи по deep-link, получает подтверждение и напоминания за 24 ч/1 ч; рабочая группа «ДокторЛор» получает уведомление о каждой новой записи; (2) `GET /api/public/slots` дополнительно отдаёт все старты дня с доступностью и причинами, `/zapis` показывает занятые/недоступные слоты серыми `disabled`, для закрытого дня — текст «Кабинет не работает в этот день»; (3) исправляется семантика исключений (`Заблокировать время` = интервал) и адаптивная вёрстка «Свободных окон»/карточек в админ-календаре. Ответы: 60 + 7 добивающих вопросов, P0 закрыты; не-дефолтные ответы — Q5/Q61 (уведомления в группу), Q8/Q64 (вёрстка/расчёт админки), Q10/Q66 (текст закрытого дня); Q62–Q67 приняты по дефолтам. Скриншота бага админки нет — берём дефолт Q64.

## 2. Критерии приёмки

- [ ] `GET /api/public/slots` возвращает `{slots, all_slots: [{start_at, available, reason}], day_closed}`; `slots` — только `available=true`; старые тесты/клиенты, читающие `slots`, совместимы.
- [ ] Для 30-мин услуги при занятом 12:00–12:30 слоты 11:40/11:50/12:00/12:10/12:20 — `available=false, reason="booked"`, 11:30 и 12:30 — доступны; `past`/`cutoff`/`horizon`/`lunch`/`exception` выставляются по приоритету.
- [ ] При `now=13:00` (МСК) слоты 13:00–14:50 имеют `reason="cutoff"`, 15:00 доступен.
- [ ] Не-закрытое исключение 12:00–15:00 блокирует пересекающие слоты; свободные окна админки вычитают его так же; закрытый день (`is_closed=true`) даёт `day_closed=true`, `slots=[]`, `all_slots=[]`.
- [ ] `/zapis`: недоступные слоты видны как `disabled` с причиной, выглядят серыми + зачёркнутыми, `aria-disabled`/описание; клик не выбирает; при закрытом дне показывается «Кабинет не работает в этот день»; при смене даты/услуги/после «Записаться ещё» слоты перезагружаются.
- [ ] В форме есть необязательный блок Telegram: отдельный чекбокс согласия, кнопка «Подключить Telegram» (только при валидном телефоне и согласии) вызывает `POST /api/public/telegram/link` и даёт deep-link `https://t.me/doctorlorPZ_bot?start=<token>`; ошибка/недоступность Telegram не блокирует запись.
- [ ] `AppointmentCreate.consents.telegram` сохраняется в `consent_logs` (`ConsentType.TELEGRAM`, granted=true/false); при `telegram_consent=true` создаются `planned`-логи подтверждения и напоминаний (прошлые `scheduled_at` — `skipped`), плюс всегда `admin_new_booking` для группы.
- [ ] Ручная запись из админки создаёт только `admin_new_booking` (без пациента).
- [ ] Привязка: `POST /public/telegram/link` требует `X-Internal-Token`, `consent=true`, телефон `+7XXXXXXXXXX`, создаёт одноразовый токен (TTL 30 мин, в БД только SHA-256), возвращает deep-link; `telegram_bot_username` без @ в env допустим.
- [ ] Webhook: `POST /api/telegram/webhook` (Vercel) исключён из gate-matcher; FastAPI `POST /internal/telegram/webhook` проверяет `X-Telegram-Bot-Api-Secret-Token` (401 при неверном/пустом), обрабатывает `/start <token>` только в private-чате (привязывает chat_id, очищает токен), `/stop` деактивирует привязку; остальные апдейты игнорирует с 200.
- [ ] `POST /internal/notifications/run` требует `X-Cron-Token` (401 при неверном/пустом), при `TELEGRAM_ENABLED=false`/пустом токене возвращает нули и никого не отправляет; при включённом — отправляет due `planned`/зависшие `sending` (старше 10 мин) с атомарным захватом, резолвит chat_id пациента по активной привязке телефона, пишет `sent`/`provider_message_id`/`sent_at` или ретраит/`failed` (3 попытки, `retry_after` для 429), пропущенные — `skipped`.
- [ ] Повторный запуск dispatch не отправляет одно уведомление дважды; отменённая/завершённая запись и `/stop` дают `skipped`.
- [ ] Тексты сообщений: подтверждение/напоминание/группа соответствуют Q13/Q63/Q38; `payload_preview` без ФИО/телефона; ошибки Telegram-клиента не содержат токен.
- [ ] Админ-журнал показывает канал `Telegram`, тип `admin_new_booking`, новые статусы, время отправки/ошибку/попытки; API отдаёт новые поля без chat_id.
- [ ] Админ-календарь: сетка/карточки не переполняются и не пересекаются на мобильном/ПК (min-width:0, переносы длинных строк, `minmax(0,...)`), свободные окна считаются корректно.
- [ ] `alembic upgrade head` на SQLite (populated 0002→0003) и `alembic check` зелёные; pytest API, web unit, typecheck, lint, build зелёные (E2E — если доступен Chrome).
- [ ] Документация обновлена: `docs/CHANGELOG.md`, `docs/TASKS.md`, `docs/PROJECT.md`, `docs/ARCHITECTURE.md`, `docs/CODE_GUIDE.md`, `docs/DEPLOY.md`, `docs/ADMIN_GUIDE.md`, `.env.example`; без секретов.

## 3. Что НЕ входит

- Реальные SMS/email/MAX и уведомления владельцу в личку; отмены/переносы в группу.
- Массовая рассылка, медиа/фото в Telegram, кнопки inline, ответы бота с меню, локализация.
- Настройка бота в админке, роли для тестовой отправки, кнопка отвязки в админке.
- Переопределение часов дня через исключение (старая семантика удаляется), оплата, переезд в РФ, 2FA.
- Создание внешнего cron-аккаунта и прописка секретов в Render/Vercel в рамках кода — это ручной deploy-шаг (Task 4).
- Сохранение старой mock-отправки `MOCK_PLANNED` для новых записей (старые строки в БД остаются).

## 4. Допущения

| # | Допущение | Если не так — что меняется |
|---|---|---|
| 1 | Q64: «криво в админке» = вёрстка/переполнение + расхождение семантики исключений; скриншота нет | Если пользователь покажет другой экран — точечно правим CSS/разметку этого блока |
| 2 | Реальные Telegram-логи создаются всегда (даже при `TELEGRAM_ENABLED=false`), но dispatch при выключенном флаге ничего не отправляет; `planned` остаются в журнале | Если надо не создавать — обернуть планирование флагом и обновить тесты |
| 3 | `consents.telegram` — отдельное согласие; `consents.reminders` остаётся для совместимости, но реальные Telegram-напоминания создаются по `telegram=true` | Если напоминания должны требовать оба флага — добавить проверку `reminders` |
| 4 | Привязка пациента по телефону (`telegram_bindings.phone` unique), один активный чат на телефон; `/stop` очищает chat_id | Если нужна привязка к записи — переделать таблицу/токены |
| 5 | Текст закрытого дня — «Кабинет не работает в этот день»; показывается при `day_closed` (выходной/исключение), не при «все занято» | Поменять строку/условие в `SlotPicker` |
| 6 | Внешний cron будет создан/настроен после деплоя; endpoint работает без него | Если cron другой — изменить заголовок/метод вызова |
| 7 | `TELEGRAM_ENABLED=false` по умолчанию; live-включение после добавления env в Render и `setWebhook` | Если нужно включить сразу — прописать env до деплоя |

## 5. Открытые вопросы

- Q64 остаётся без скриншота: чиним очевидные причины переполнения (grid `minmax(0,...)`, `min-w-0`, переносы) и расхождение исключений; если пользователь позже пришлёт скриншот — докрутим.
- Реальный `TELEGRAM_BOT_TOKEN`/`CRON_SECRET`/`TELEGRAM_WEBHOOK_SECRET` в Render/Vercel и `setWebhook` не настроены в коде (секреты не коммитим); deploy-шаг описан в Task 4.
- E2E Playwright требует Chrome; если браузера нет в окружении, прогоняем API/unit/typecheck/lint/build и отмечаем ограничение.

## 6. Подход

- **Слоты:** новый `generate_slot_grid()` в `api/app/slots.py` возвращает `SlotGrid(day_closed, options)`; `generate_slots()` остаётся обёрткой со свободными `start_at` (совместимость для создания записи/переноса/админки). `_day_hours()` перестаёт трактовать не-закрытое исключение как часы дня: часы берутся из шаблона, не-закрытые исключения с обоими временами — блокируемые интервалы. `SlotList` расширяется `all_slots` и `day_closed`.
- **Telegram:** `NotificationLog` расширяем каналом `telegram`, типом `admin_new_booking`, статусами `planned/sending/sent/failed` (+ legacy mock), полями доставки; новая таблица `telegram_bindings`. Планирование при создании записи создаёт логи, dispatch по cron отправляет идемпотентно. Публичная запись `/public/telegram/link` выдаёт deep-link; Vercel webhook проксирует апдейты в FastAPI; FastAPI проверяет секрет и обрабатывает `/start`/`/stop`.
- **Фронтенд:** `SlotPicker` читает `all_slots`/`day_closed`, рисует disabled-кнопки с причинами и блок закрытого дня; в контактах — необязательный Telegram-блок; админ-календарь получает адаптивные исправления, админ-журнал — новые типы/статусы.
- **Почему не long polling / не Vercel Cron:** Render free засыпает, long polling ненадёжен; Vercel Hobby cron не запускается каждую минуту. Исходящие вызовы Bot API идут с зарубежного Render, входящий webhook — через Vercel; расписание — внешний cron раз в минуту на защищённый endpoint.

## 7. Безопасность, данные и приватность

- **Активы:** токен бота, `CRON_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, внутренний токен, JWT, ПДн пациентов (ФИО/телефон в группе по согласованному Q63), целостность расписания.
- **Матрица:** gate → все публичные страницы; админ — JWT owner/admin; `/public/*` и `/internal/notifications/run` — секреты; webhook — Telegram secret header; прямой `/admin` 404.
- **Привязка:** deep-link токен ≥32 hex, одноразовый, TTL 30 мин, в БД SHA-256; `/start` только private chat; нельзя привязать чужой chat_id угаданным токеном; `/start` rate limit 1 запрос / 5–10 с на chat_id (in-memory для демо).
- **Webhook/cron:** Vercel route исключён из gate-matcher, но FastAPI проверяет секрет до обработки; cron-endpoint проверяет `X-Cron-Token`; пустой секрет = 401 (fail closed); таймауты 10 с; лимит тела webhook небольшой.
- **ПДн:** `consents.telegram` в `consent_logs`; `payload_preview` без ФИО/телефона; admin-журнал не показывает chat_id; сообщения пациенту — имя/услуга/дата/время/цена/адрес/телефон кабинета; в группу — ФИО, телефон, услуга, дата/время, цена, источник (по Q63); логи/ошибки без токена/телефона/chat_id.
- **Секреты:** локально `~/.config/doctor-lor/telegram-bot.env` (chmod 600, вне git), на платформах env; при утечке — `/revoke` в BotFather и замена env.
- **Зависимости:** новых тяжёлых зависимостей нет (Telegram — stdlib `urllib`/`urllib.parse`/`json`); секреты не попадают в ответы/исключения.

## 8. Файлы

| Файл | Создать/изменить | Ответственность |
|---|---|---|
| `api/app/slots.py` | изменить | `SlotOption`/`SlotGrid`, `generate_slot_grid`, `generate_slots`, блок-исключения, причины |
| `api/app/schemas.py` | изменить | `SlotAvailability`, `SlotList.all_slots/day_closed`, `Consents.telegram`, `TelegramLinkRequest/Response` |
| `api/app/config.py` | изменить | поля Telegram/cron из env |
| `api/app/models.py` | изменить | enums, поля `NotificationLog`, `TelegramBinding` |
| `api/alembic/versions/0003_telegram_notifications.py` | создать | миграция Telegram-привязок/полей/статусов/индексов/check constraints |
| `api/app/telegram.py` | создать | `send_message`, `SentMessage`, `TelegramAPIError` |
| `api/app/notifications.py` | изменить | планирование Telegram-логов, шаблоны, `dispatch_due_notifications` |
| `api/app/routers/public.py` | изменить | `all_slots`/`day_closed` в `/slots`, `POST /telegram/link`, согласие TELEGRAM, планирование, cancel skip |
| `api/app/routers/admin.py` | изменить | ручная запись → группа, skip/reschedule статусы `planned`, `NotificationOut` |
| `api/app/routers/telegram.py` | создать | `POST /internal/notifications/run`, `POST /internal/telegram/webhook` + зависимости секретов |
| `api/app/main.py` | изменить | подключить telegram-роутер |
| `api/app/admin_schemas.py` | изменить | новые поля `NotificationOut` |
| `api/tests/*` | изменить/создать | тесты слотов, API, Telegram-клиента, dispatch, webhook, cron, миграций; обновить старые notification-тесты |
| `web/components/booking-form.tsx` | изменить | `SlotPicker` all_slots/disabled/closed day; Telegram-блок/consent/link |
| `web/lib/types.ts` | изменить | типы `SlotOption`/`SlotList`/Telegram link (если нужно) |
| `web/app/api/telegram/webhook/route.ts` | создать | прокси webhook в FastAPI (X-Internal-Token + Telegram secret header) |
| `web/proxy.ts` | изменить | исключить `api/telegram/webhook` из gate-matcher |
| `web/app/admin/(panel)/calendar-client.tsx` | изменить | min-w-0/minmax-сетка, разметка свободных окон, защита от нулевых cuts |
| `web/components/admin/admin-ui.tsx` | изменить | `useAdminData`: сброс stale data при смене path |
| `web/app/admin/(panel)/dashboard-client.tsx` | изменить | minmax-сетка при необходимости |
| `web/app/admin/admin.css` | изменить | защита от переполнения/пересечений, стили бейджей статусов |
| `web/lib/admin-types.ts`, `web/lib/admin-format.ts`, `web/app/admin/(panel)/notifications-client.tsx` | изменить | `telegram`, `admin_new_booking`, новые статусы, поля доставки |
| `web/lib/*.test.ts`, `web/tests/unit/*`, `web/tests/booking.spec.ts`, `web/tests/admin.spec.ts` | изменить/создать | unit-тесты webhook/формата/UI-логики, обновить моки слотов |
| `docs/*`, `.env.example` | изменить | CHANGELOG/TASKS/PROJECT/ARCHITECTURE/CODE_GUIDE/DEPLOY/ADMIN_GUIDE/env |

## 9. Задачи

### Задача 1: Слоты — `all_slots`, причины недоступности, исключения-блокировки

**Файлы:** `api/app/slots.py`, `api/app/schemas.py`, `api/app/routers/public.py`, `api/tests/test_slots.py`, `api/tests/test_booking.py`, `api/tests/test_admin.py`.

**Interfaces:**
- `generate_slot_grid(date, service, template, exceptions, appointments, now) -> SlotGrid`; `SlotGrid.day_closed: bool`, `SlotGrid.options: list[SlotOption]`; `SlotOption.start_at: datetime, available: bool, reason: str | None`; `generate_slots(...) -> list[datetime]` возвращает только доступные `start_at`.
- Причины: `past`, `cutoff`, `horizon`, `booked`, `exception`, `lunch` (приоритет в этом порядке); при `day_closed=True` `options=[]`.
- `_day_hours`: только шаблон + `is_closed`; не-закрытое исключение с `start_time` и `end_time` (и `end>start`) — блокируемый интервал; без времён — no-op. `_lunch`: если у шаблона lunch_start/lunch_end пустые (или один пустой) — обеда нет; если оба заданы и lunch_end > lunch_start — использовать их; скрытого дефолта 13:00–13:15 при пустых полях нет (seed задаёт 13:00–13:15). `ScheduleExceptionCreate`: при `is_closed=false` разрешить только оба времени или оба None (частичное → 422).
- `SlotList`: `slots: list[datetime]`, `all_slots: list[SlotAvailability] = []`, `day_closed: bool = False`; `public.list_slots` заполняет все поля из `generate_slot_grid`, `create_appointment`/admin продолжают использовать `generate_slots`.

**Шаги:**
- [ ] Тесты `api/tests/test_slots.py`: заменить `test_exception_overrides_day_hours_and_keeps_lunch` на блокировку 12:00–15:00 (10:00/11:30 свободны, 11:40–14:50 пересекают блок и недоступны, 15:00 свободен, обед внутри блока); оставить closed wins/no times; тесты причин: `booked`, `lunch`, `past`, `cutoff` (13:00→14:50 disabled, 15:00 available), `horizon`, `day_closed`; `generate_slots` совместим.
- [ ] Тесты API: `/public/slots` возвращает `all_slots`/`day_closed`, `slots` = available; закрытый день (`is_closed=true`) даёт `day_closed=true`, пустые списки; занятая запись даёт `booked`; существующие тесты `test_booking.py`/`test_admin.py` на слоты зелёные.
- [ ] Реализовать `slots.py`/`schemas.py`/`public.py`, прогнать `APP_ENV=test .venv/bin/pytest api/tests/test_slots.py api/tests/test_booking.py api/tests/test_admin.py -q`.
- [ ] Проверка: `pytest` зелёный; `176?` обновить число тестов в отчёте.

### Задача 2: Backend Telegram — модели, миграция, клиент, планирование, dispatch, привязка, webhook, cron

**Файлы:** `api/app/config.py`, `api/app/models.py`, `api/alembic/versions/0003_telegram_notifications.py`, `api/app/telegram.py`, `api/app/notifications.py`, `api/app/routers/public.py`, `api/app/routers/admin.py`, `api/app/routers/telegram.py`, `api/app/main.py`, `api/app/admin_schemas.py`, `api/tests/*`.

**Interfaces:**
- Config: `telegram_enabled: bool = False`, `telegram_bot_token: str = ""`, `telegram_bot_username: str = ""`, `telegram_admin_chat_id: int | None = None`, `telegram_webhook_secret: str = ""`, `cron_secret: str = ""`; `notifications_enabled` оставить legacy или удалить, обновив тесты.
- Модели: `ConsentType.TELEGRAM="telegram"`, `NotificationChannel.TELEGRAM="telegram"`, `NotificationKind.ADMIN_NEW_BOOKING="admin_new_booking"`, `NotificationStatus`: `PLANNED="planned"`, `SENDING="sending"`, `SENT="sent"`, `FAILED="failed"` + legacy `MOCK_PLANNED/SKIPPED/MOCK_SENT`. `NotificationLog` + `recipient_chat_id BigInteger null`, `sent_at`, `failed_at`, `locked_at`, `attempts int not null default 0`, `provider_message_id String(64) null`, `error String(500) null`; индекс `(status, scheduled_at)`. `TelegramBinding`: id, `phone String(20) unique`, `chat_id BigInteger null index`, `is_active bool default false`, `token_hash String(64) unique null`, `token_expires_at DateTime(tz) null`, `consent_granted_at`, `consent_document_version String(50)`, `consent_ip_hash String(64)`, `consent_user_agent String(500)`, `created_at`, `updated_at`.
- `api/app/telegram.py`: `SentMessage(message_id: int)`, `TelegramAPIError(message, retry_after: int | None = None)`, `send_message(chat_id: int, text: str, *, token: str, timeout: float = 10.0, opener=None) -> SentMessage`; stdlib `urllib`; ошибки без токена/URL, HTTP 429 → `retry_after`, сеть/таймаут/5xx → `TelegramAPIError`.
- `notifications.py`: `plan_appointment_notifications(appointment, service_name, *, telegram_consent: bool) -> list[NotificationLog]`: всегда создаёт `admin_new_booking` (`channel=telegram`, `status=planned`, `scheduled_at=now_utc`, `recipient_chat_id=settings.telegram_admin_chat_id`, preview без ПДн); при `telegram_consent=True` — `confirmation` (`planned`, `scheduled_at=now_utc`) и `reminder_24h`/`reminder_1h` (`planned`, если `scheduled_at > now_utc`, иначе `skipped`); preview без ФИО/телефона. `dispatch_due_notifications(db, *, now=None, send_fn: Callable[[int,str], SentMessage] | None = None, limit=50) -> DispatchSummary(sent, skipped, failed, retried)`: при `not settings.telegram_enabled`/пустом токене — нули; выбирает `planned` с `scheduled_at <= now` и `sending` с `locked_at <= now-10m`, `attempts < 3`; атомарный claim (`status=sending`, `locked_at=now`, `attempts+=1`, commit); если запись не `confirmed` → `skipped`; chat_id: admin — `recipient_chat_id or settings.telegram_admin_chat_id`, patient — `recipient_chat_id` или активная привязка по `patient_phone`; нет chat_id → `skipped`; шлёт через `send_fn` или `send_message` с токеном; успех → `sent`+`sent_at`+`provider_message_id`; ошибка → при `attempts>=3` `failed`+`failed_at`, иначе `planned`+`scheduled_at=now+retry_after||60s`; ошибки обрезать до 500 и без токена/телефона. Тексты: константы `CLINIC_ADDRESS="Ростовская, 6"`, `CLINIC_PHONE="+7 (48535) 6-01-06"`; дата `ДД.ММ.ГГГГ`, время `ЧЧ:ММ` МСК, цена `1500 ₽`; шаблоны Q13/Q63/Q38.
- Rорuter `api/app/routers/telegram.py`: `POST /internal/notifications/run` (header `X-Cron-Token` == `settings.cron_secret`, constant-time, пустой/неверный → 401) → `dispatch_due_notifications`, commit, ответ `{sent, skipped, failed, retried}`; `POST /internal/telegram/webhook` (header `X-Telegram-Bot-Api-Secret-Token` == `settings.telegram_webhook_secret`, constant-time, fail closed 401): message в private chat; `/start <token>` ищет binding по `sha256(token)`, `token_expires_at > now`, ставит `chat_id`, `is_active=True`, очищает токен; `/stop` — по `chat_id` ставит `is_active=False`, `chat_id=None`, очищает токен; игнорирует группы/прочие апдейты, отвечает `{"ok": True}`; rate limit `/start` 1/5с на chat_id (in-memory).
- `POST /public/telegram/link` (в `public.py`, под `require_internal`): тело `{phone, consent}` (`consent=false` → 422, телефон `^\+7\d{10}$`), при `not settings.telegram_enabled`/пустом username → 503; генерирует `secrets.token_hex(24)` (48 hex), `expires_at=now+30min`, upsert `TelegramBinding` по phone: `token_hash=sha256`, `token_expires_at`, consent metadata из `_request_metadata` и `DOCUMENT_VERSION`; возвращает `{deep_link: "https://t.me/<username_без_@>?start=<token>", expires_at: to_moscow(expires_at)}`.
- `Consents` + `telegram: bool = False`; `AppointmentCreate` принимает; `_record_consents(..., telegram: bool)` добавляет `ConsentLog(consent_type=TELEGRAM, granted=telegram)`. `public.create_appointment` вызывает `plan_appointment_notifications(..., telegram_consent=payload.consents.telegram)`; `admin.create_appointment` — `telegram_consent=False`.
- Cancel/complete/no_show (`public.cancel_appointment`, `admin._skip_planned_reminders`) переводят `REMINDER_24H/1H` со статусом `PLANNED` в `SKIPPED`; `_reschedule_planned_reminders` сдвигает только `PLANNED`.
- `admin_schemas.NotificationOut` + `sent_at`, `failed_at`, `attempts`, `provider_message_id`, `error` (без chat_id); `admin.list_notifications` заполняет.
- Migration `0003`: создать `telegram_bindings`; добавить колонки/индекс в `notification_logs`; обновить CHECK-ограничения `notification_channel`, `notification_kind`, `notification_status`, `consent_type` (batch для SQLite, обычные ALTER для PostgreSQL — проверить имена `ck_*`); downgrade удаляет новое и восстанавливает старые CHECK. Добавить тест миграции 0002→0003 на заполненной SQLite (старые mock-строки сохраняются, новые значения вставляются, таблица есть, `alembic check` после head).

**Шаги:**
- [ ] Написать/обновить тесты: `test_migrations` (0003), `test_telegram_client.py`, `test_notifications_dispatch.py`, `test_telegram_routes.py`, public/admin booking tests (consents telegram, admin log, cancel/reschedule, no PII preview, missing binding skip, admin manual log, retry/429/failed/idempotent/disabled, cron/webhook auth, link token TTL/hash/consent/503, `/start` private only/expired/invalid, `/stop`).
- [ ] Реализовать модели/конфиг/миграцию/клиент/планирование/dispatch/роуты; обновить существующие notification-тесты под новые статусы/логи.
- [ ] Проверка: `APP_ENV=test .venv/bin/pytest api/tests -q`; `alembic upgrade head` на временной SQLite + `alembic check`; отдельно проверить, что ошибки Telegram-клиента не содержат токен.

### Задача 3: Frontend — слоты disabled, закрытый день, Telegram-привязка, webhook, админка

**Файлы:** `web/components/booking-form.tsx`, `web/lib/types.ts`, `web/app/api/telegram/webhook/route.ts`, `web/proxy.ts`, `web/app/admin/(panel)/calendar-client.tsx`, `web/app/admin/admin.css`, `web/lib/admin-types.ts`, `web/lib/admin-format.ts`, `web/app/admin/(panel)/notifications-client.tsx`, тесты `web/tests/*`, `web/lib/*.test.ts`, `web/tests/unit/*`.

**Interfaces:**
- `SlotList` type `{slots: string[]; all_slots?: {start_at: string; available: boolean; reason: string | null}[]; day_closed?: boolean}`; совместимость со старыми моками без `all_slots` (тогда все `slots` доступны, `day_closed=false`).
- `SlotPicker`: при `day_closed` — блок «Кабинет не работает в этот день»; иначе сетка по `all_slots`/`slots`: доступные кликабельны, недоступные `<button type="button" disabled aria-disabled="true" aria-label="{ЧЧ:ММ} — {причина}" title=...>` с серым/зачёркнутым видом (`line-through`, opacity), клик не выбирает; причины: `booked→Занято`, `lunch→Обед`, `past→Время прошло`, `cutoff→Нельзя записаться менее чем за 2 часа`, `horizon→Далеко от текущей даты`, `exception→Недоступно`; если `all_slots` пуст и не closed — прежнее «Нет свободного времени…»; если выбранный слот пропал после перезагрузки — сбросить `onSelect(null)`.
- Telegram-блок в контактах: `telegramConsent` (отдельный чекбокс «Согласен получать подтверждение и напоминания о записи в Telegram»), кнопка «Подключить Telegram» (`type=button`, disabled без валидного телефона/согласия/загрузки), POST `/api/public/telegram/link` `{phone, consent:true}`; при успехе показать ссылку/открыть deep-link в новой вкладке; ошибка показывается текстом и не блокирует отправку; при изменении телефона сбросить ссылку; в payload `consents: {pd:true, reminders: remindersConsent, telegram: telegramConsent}`; resetForm сбрасывает Telegram-состояние.
- `web/app/api/telegram/webhook/route.ts`: `runtime="nodejs"`, `dynamic="force-dynamic"`, POST читает JSON/текст, при отсутствии `API_BASE_URL`/`API_INTERNAL_TOKEN` → 503, шлёт в `${API_BASE_URL}/internal/telegram/webhook` с `X-Internal-Token`, `X-Telegram-Bot-Api-Secret-Token` (из входящего заголовка), `Content-Type`, `cache:"no-store"`, timeout 10s; возвращает upstream JSON/статус; ошибка сети → 503; helper можно вынести в `web/lib/telegram-webhook.ts` и покрыть unit-тестом.
- `web/proxy.ts`: matcher исключает `api/telegram/webhook(?:/|$)` (webhook не редиректится на `/gate`); не менять поведение остальных маршрутов.
- `calendar-client.tsx`: обёртки grid `min-w-0`/`xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]`, `AdminCard className="min-w-0"`, правый столбец `min-w-0 content-start`; free windows/appointments допускают перенос длинных строк; логика `subtractWindow` остаётся, но после backend-фикса исключения блокируются одинаково. Обед в календаре: показывать/вычитать только если заданы оба поля (уже так), без дефолта; `subtractWindow` игнорирует нулевые/обратные интервалы.
- `admin-ui.tsx`: `useAdminData` при смене `path` сбрасывает старые `data` (и не смешивает данные прошлой даты с новым запросом), сохраняя загрузку/ошибки для нового пути; при reload можно сохранить текущие данные до ответа. Это устраняет показ чужих свободных окон при переключении даты.
- `dashboard-client.tsx`: заменить `xl:grid-cols-[...fr...]` на `minmax(0,...)` при наличии таких же сеток.
- `admin.css`: `.admin-card { min-width: 0; }`, `.admin-free-window`/`.admin-appointment`/`.admin-list__item` `overflow-wrap: anywhere`/`min-width:0`, `flex-wrap` где нужно, `.admin-inline .admin-field { flex: 1 1 160px; }`, `.admin-inline .admin-btn { flex: 0 0 auto; }`; стили бейджей `telegram`/статусов (`planned/sending/sent/failed/...`).
- `admin-types.ts`: `NotificationChannel |= "telegram"`, `NotificationKind |= "admin_new_booking"`, `NotificationStatus |= "planned"|"sending"|"sent"|"failed"` (+legacy); `AdminNotification` + `sent_at/failed_at/attempts/provider_message_id/error`; `admin-format.ts`: labels; `notifications-client.tsx`: описания, колонка/детали отправки/ошибки, аккуратные классы статусов.

**Шаги:**
- [ ] Написать/обновить unit/E2E-тесты: `telegram-webhook` helper/route; booking E2E моки слотов с `all_slots` (disabled booked/cutoff/closed day, текст «Кабинет не работает в этот день», Telegram-блок: кнопка disabled без согласия/телефона, запрос payload, ссылка/ошибка, `consents.telegram` в POST); проверить, что старые моки без `all_slots` работают; обновить admin E2E/утилиты при необходимости.
- [ ] Реализовать `booking-form.tsx`, типы, webhook route/helper, proxy, admin calendar/CSS/notification labels/UI.
- [ ] Проверка: `cd web && npm run test:unit && npm run typecheck && npm run lint && npm run build`; E2E если доступен Chrome (`PLAYWRIGHT_CHROME_PATH`), иначе зафиксировать ограничение.

### Задача 4: Документация, env-шаблон и deploy-чеклист

**Файлы:** `docs/CHANGELOG.md`, `docs/TASKS.md`, `docs/PROJECT.md`, `docs/ARCHITECTURE.md`, `docs/CODE_GUIDE.md`, `docs/DEPLOY.md`, `docs/ADMIN_GUIDE.md`, `.env.example` (без секретов).

**Шаги:**
- [ ] Обновить CHANGELOG (запись о Telegram/слотах/админке/тестах) и TASKS (статус задачи), PROJECT (текущее состояние, новые env/интеграция), ARCHITECTURE/CODE_GUIDE (поток Telegram, webhook, cron, all_slots, исключения), ADMIN_GUIDE (журнал уведомлений), DEPLOY (env-переменные `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`, миграция `alembic upgrade head`, `setWebhook` на `https://<vercel>/api/telegram/webhook` с `secret_token`, внешний cron раз в минуту на `POST https://<render>/internal/notifications/run` с `X-Cron-Token`, как проверить и откатить; без реальных значений токенов).
- [ ] `.env.example`: новые имена переменных с заглушками/комментариями; `notifications_enabled` пометить legacy или заменить.
- [ ] Финальная проверка: API pytest полностью, web unit/typecheck/lint/build, при наличии Chrome — E2E; `git status`/`git diff --stat`; проверить отсутствие секретов в diff.

## 10. Риски

| Риск | Вероятность | Чем ловим |
|---|---|---|
| Ошибка миграции CHECK-ограничений на SQLite/Postgres | средняя | Тест populated 0002→0003, `alembic check`, прогон на SQLite; перед Neon — бэкап/ветка |
| Дубли Telegram при повторном cron/рестарте | средняя | Атомарный claim, статусы `sending/sent`, тесты двойного dispatch |
| Пациент не получает сообщение при расхождении телефона/привязки | средняя | Тест `/start` + booking с тем же `+7...`, fallback поиска binding по appointment.patient_phone; лог `skipped` |
| Утечка токена/ПДн в логи или preview | средняя | Явные тесты на ошибки клиента/preview/журнал; не логировать URL токена |
| Потеря старой семантики «сокращённого дня» | низкая | Пользователь подтвердил блокировку интервала (Q10); тесты переписаны; при необходимости отдельное поле exception |
| Вёрстка админки без скриншота | средняя | `min-w-0`/`minmax(0,...)`/overflow-wrap, визуальная проверка на 375/768/1440 если возможно; пользователь проверит live |
| Render free засыпает / внешний cron не настроен | средняя | Endpoint идемпотентен, cron разбудит; в DEPLOY — шаги настройки и ручной curl |
| `setWebhook` не выполнен после деплоя | средняя | Deploy-чеклист: `setWebhook` с секретом, проверка `getWebhookInfo`, тест `/start` в private |

## 11. Финальная проверка

```bash
cd /home/vlad/doctor-lor-12.2026

# 1. API
APP_ENV=test .venv/bin/pytest api/tests -q

# 2. Миграции на временной SQLite (в тестах) + alembic check на head
cd api && APP_ENV=development DATABASE_URL=sqlite+pysqlite:///./local.db ../.venv/bin/alembic upgrade head
# ожидается: upgrade head без ошибок; при необходимости проверить новую таблицу/колонки
cd ..

# 3. Web
cd web && npm run test:unit && npm run typecheck && npm run lint && npm run build

# 4. Проверка отсутствия секретов в диффе
cd .. && git diff --stat && git diff -- . ':!docs' | grep -nE 'TELEGRAM_BOT_TOKEN=[0-9]|api\.telegram\.org/bot[0-9]' && echo SECRET_LEAK || echo no-secrets

# 5. Live после деплоя (вручную): env Render/Vercel, alembic upgrade head на Neon,
#    setWebhook, cron curl, /start тестовым аккаунтом, тестовая запись → сообщение в группу.
```

## 12. Если что-то пошло не так

- Миграция 0003 упала на SQLite/Postgres → остановиться, inspect constraints (`sqlite_master`, `pg_constraint`), исправить имена `ck_*`/batch, повторить на временной БД; на Neon не применять до зелёного теста.
- Telegram API 401/404 → проверить `TELEGRAM_BOT_TOKEN` в env (не печатать), `getMe`; 403/400 chat not found → проверить `TELEGRAM_ADMIN_CHAT_ID`/привязку пациента; 429 → `retry_after`, повторить позже.
- Webhook отвечает 307/404 → проверить `proxy.ts` matcher и путь `/api/telegram/webhook`, `setWebhook` URL/secret; смотреть ответ FastAPI 401 (неверный `TELEGRAM_WEBHOOK_SECRET`).
- Cron не отправляет → проверить `TELEGRAM_ENABLED=true`, `CRON_SECRET`/заголовок `X-Cron-Token`, лог Render, ручной `curl`; статусы в админ-журнале.
- Откат кода: вернуть предыдущий коммит Vercel/Render; миграция 0003 downgrade возвращает схему 0002 (сначала удалить строки с новыми значениями при необходимости); секреты отозвать в BotFather `/revoke` и обновить env.
