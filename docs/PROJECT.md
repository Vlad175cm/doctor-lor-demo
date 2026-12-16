# Доктор ЛОР — новый сайт клиники

> Живой документ. Обновляется агентом в каждой задаче.

## Цели
- Новый сайт клиники «Доктор ЛОР» (Переславль-Залесский): главная, врач, услуги и цены, запись, информация, контакты.
- Онлайн-запись на реальные слоты с админкой, подтверждением и напоминаниями в Telegram за 24 ч и 1 ч.
- Соответствие требованиям к сайтам медорганизаций: 118н, ПП РФ № 659, 152-ФЗ (для production).
- Быстрый, доступный, приятный сайт; версия для слабовидящих; SEO (в демо noindex).

## Текущее состояние
- Демо задеплоено: Vercel `https://doctor-lor-demo.vercel.app`, Render `https://doctor-lor-api.onrender.com`, Neon `doctor-lor-demo`.
- Публичный сайт: «кабинет» вместо «клиники», ЯГМА 1997–2003, стаж 24 года, один блок о приёме детей с 1 месяца, одно фото на главной; без рейтингов, отзывов и демо-дисклеймеров.
- Админка: секретный путь, 24-часовое время, все записи по умолчанию, контент и цены отражаются на сайте; календарь учитывает обед (если задан), исключения и записи; при загрузке/ошибке данных свободные окна не считаются по неполным данным; адаптивная вёрстка без переполнений.
- Слоты: `GET /api/public/slots` отдаёт `slots` (свободные), `all_slots` (вся 10-минутная сетка с `available`/`reason`: `past`, `cutoff`, `horizon`, `booked`, `exception`, `lunch`) и `day_closed`. Во фронте занятые/недоступные слоты показываются disabled с причиной; при закрытом дне — «Кабинет не работает в этот день»; при 13:00 недоступны 13:00–14:50, 15:00 доступен (отсечка 2 часа).
- Исключения расписания: `is_closed=true` закрывает весь день; не-закрытое с обоими временами блокирует пересекающиеся слоты, не меняя часы дня (единая семантика для админки и API); обед применяется только если заданы оба поля шаблона.
- Telegram-уведомления (live): реальный бот `@doctorlorPZ_bot`; пациент по deep-link привязке получает подтверждение, напоминания за 24 ч и за 1 ч; рабочая группа «ДокторЛор» получает уведомление о каждой новой записи (онлайн и ручная из админки). Отправка — `POST /internal/notifications/run` с `X-Cron-Token` (внешний cron cron-job.org job `9094462` раз в минуту), webhook — Vercel `/api/telegram/webhook` → FastAPI `/internal/telegram/webhook` (секрет Telegram, только private `/start <token>` и `/stop`). SMS/email/MAX не подключены. Live-проверка 16.12.2026: тестовая запись → сообщение в группу, статус `sent`, `message_id 13`; тестовая запись и её логи удалены.
- Модели/миграции: `0001`, `0002`, `0003` (таблица `telegram_bindings`, поля доставки и новые enum-статусы/каналы в `notification_logs`, `consent_type=telegram`); Neon применён `0003 (head)`.
- Vercel + Render + Neon работают; gate, `/admin` 404, секретный вход, запись и админка проверены; Render задеплоен с Telegram-env, webhook зарегистрирован (`getWebhookInfo`: pending 0), cron возвращает 200. Neon: 32 услуги, 6 дней расписания, один owner `lyzlov`, 6 записей (пользовательские тестовые на 17–18.12.2026), 0 активных Telegram-привязок; бэкап перед очисткой 14.12.2026 — `/home/vlad/backups/neon-cleanup-20261214-210341.json`.
- Новые пароли и секретный путь — в Vercel env и `~/.config/doctor-lor/deploy.env` (не в git); токен бота и Telegram-секреты — в Render env и `~/.config/doctor-lor/telegram-bot.env` (chmod 600, не в git); ключи Render и cron-job.org — в `~/.config/doctor-lor/render-api-key` и `cronjob-api-key` (chmod 600, не в git).
- GitHub-репозиторий `Vlad175cm/doctor-lor-demo` публичный; секретов/PII в tracked-файлах нет.
- Тесты: API 258 passed (pytest, SQLite; запуск `.venv/bin/python -m pytest api/tests -q`, у `.venv/bin/pytest` устаревший shebang); web unit 185 passed (Vitest); E2E Playwright 84 сценария в 6 файлах (в этом окружении не запускались — нет Chromium); `next build`, typecheck, lint зелёные.
- Документация: `docs/` (CODE_GUIDE, ARCHITECTURE, DATABASE, ADMIN_GUIDE, DEPLOY, REVIEW — файл REVIEW.md удалён пользователем в рабочем дереве), планы и опросники в `docs/plans/`; для передачи ИТ-специалисту подготовлены `/home/vlad/Доктор-ЛОР_техническая-документация.docx` и сообщение (вне git, содержат доступы).

## Архитектура
- Frontend: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 (Vercel, root `web/`).
- Backend: Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic 2 (Render, root `api/`); Telegram-клиент на stdlib `urllib`.
- БД: PostgreSQL 16 на Neon (aws-eu-central-1); SQLite в тестах/локально.
- Безопасность: gate-пароль + HMAC-cookie, скрытый `ADMIN_ENTRY_PATH`, JWT в HttpOnly cookie, `X-Internal-Token`, argon2, rate limit 5/10 мин; отдельные секреты `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET` (fail closed).
- Инфраструктура демо: Vercel + Render free tier + Neon; для РФ-продакшена нужен переезд.

## Запуск
```bash
cd /home/vlad/doctor-lor-12.2026
# API локально на SQLite:
cd api
APP_ENV=development DATABASE_URL="sqlite+pysqlite:///./local.db" ../.venv/bin/alembic upgrade head
APP_ENV=development DATABASE_URL="sqlite+pysqlite:///./local.db" DEMO_ADMIN_PASSWORD='...' ../.venv/bin/python -m app.seed
APP_ENV=development DATABASE_URL="sqlite+pysqlite:///./local.db" ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
# Web — см. README.md и docs/CODE_GUIDE.md
```

## Внешние зависимости
- Домен `doctorlor.su`, DNS и текущая почта — доступ пока не подтверждён.
- Хостинг в РФ — не выбран.
- Telegram Bot API — используется (бот `@doctorlorPZ_bot`, рабочая группа «ДокторЛор», chat_id в env).
- Внешний cron-сервис (например, cron-job.org) для `POST /internal/notifications/run` раз в минуту — нужно настроить/подтвердить в Render.
- SMS/email/MAX — не подключены.
- Яндекс.Метрика, Яндекс.Карты, Яндекс.Вебмастер — планируются.
- Юридическая проверка документов — нужен юрист по медправу.

## Известные проблемы и риски
- Telegram в РФ заблокирован: сообщения идут с зарубежного Render, но пациенту нужен доступ к Telegram; запасной SMS/MAX-канал не подключён.
- Render free tier засыпает; webhook/отправка могут задерживаться, внешний cron будит сервис.
- Публичный GitHub-репозиторий; для production сделать приватным и перевыпустить секреты.
- Привязка Telegram по телефону без подтверждения владения номером — ограничение демо.
- Пароль/роль owner перезаписываются при повторном `seed` значением `DEMO_ADMIN_PASSWORD`; перед seed сделать бэкап.
- Старые mock-статусы уведомлений остаются в enum для истории; новые записи используют `planned/sending/sent/failed/skipped`.
- Неизвестно, подано ли уведомление в Роскомнадзор об обработке персональных данных.
- Юридические тексты (политика, согласия, договор) — черновики, требуют проверки юристом.
- Прайс от 14.09.2026 может быть неактуален; на текущем сайте висит более старый PDF.
- Логотип только JPEG; для шапки и favicon нужен SVG/PNG с прозрачностью.
- Нет доступов к домену/DNS в РФ — это заблокирует переезд.
