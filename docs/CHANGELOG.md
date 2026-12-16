# CHANGELOG

## 2026-12

### 2026-12-16 — T-034 — Telegram-уведомления, слоты disabled и свободные окна админки

Что: реальный Telegram-бот `@doctorlorPZ_bot`: пациент по deep-link привязке получает подтверждение и напоминания за 24 ч/1 ч, группа «ДокторЛор» (`TELEGRAM_ADMIN_CHAT_ID`) — уведомление о новой записи; добавлены `telegram_bindings`, поля доставки и статусы `planned/sending/sent/failed` (миграция 0003), идемпотентный dispatch по cron (`POST /internal/notifications/run` с `X-Cron-Token`), webhook `/api/telegram/webhook` → `/internal/telegram/webhook` (секрет Telegram, `/start <token>` только private, `/stop`). `GET /public/slots` расширен `all_slots`/`day_closed`; во фронте занятые/недоступные слоты disabled с причинами, закрытый день — «Кабинет не работает в этот день»; в форме отдельное Telegram-согласие и deep-link. Исправлены исключения расписания (блокировка интервала вместо часов дня), обед только при заданных полях, stale-данные и адаптивная вёрстка свободных окон/журнала уведомлений.
Зачем: выполнить запрос пользователя на реальные Telegram-уведомления, отображение занятых слотов и исправление админ-календаря.
Файлы: `api/app/{config.py,models.py,telegram.py,notifications.py,schemas.py,admin_schemas.py,main.py,slots.py}`, `api/app/routers/{public.py,admin.py,telegram.py}`, `api/alembic/versions/0003_telegram_notifications.py`, `api/tests/*`, `web/components/booking-form.tsx`, `web/components/admin/admin-ui.tsx`, `web/lib/{admin-*.ts,booking.ts,types.ts,telegram-webhook.ts}`, `web/app/api/telegram/webhook/route.ts`, `web/proxy.ts`, `web/app/admin/(panel)/{calendar-client.tsx,dashboard-client.tsx,notifications-client.tsx}`, `web/app/admin/admin.css`, web-тесты, `docs/*`, `.env.example`.
Проверка: `APP_ENV=test .venv/bin/python -m pytest api/tests -q` → 258 passed; `cd web && npm run test:unit` → 14 файлов / 185 passed; `npm run typecheck`, `npm run lint`, `npm run build` — OK; миграция 0002→0003 на заполненной SQLite + `alembic check` — OK; Playwright 84 сценария в 6 файлах (не запускались — нет Chromium); ревью: backend APPROVE, frontend APPROVE после исправлений. Live 16.12.2026: коммит `5bd26df` на master, Neon `alembic upgrade head` → `0003 (head)`, Vercel production задеплоен, Render env заданы и деплой `dep-dch8usflot8c73abihq0` live, webhook Telegram зарегистрирован (`getWebhookInfo` pending 0), cron-job.org job `9094462` раз в минуту → 200, тестовая запись через `/zapis` → `notification_logs` `sent` (`message_id 13`, группа «ДокторЛор»), тестовая запись/логи удалены (осталось 6 пользовательских записей).


### 2026-12-14 — T-033 — Очистка Neon от тестовых данных

Что: в Neon `doctor-lor-demo` удалены 3 тестовые записи (17.12.2026), 6 consent_logs, 9 notification_logs, 3 audit_logs, 5 login_attempts и тестовый админ `ivanova`; сохранены `lyzlov` (owner), 32 услуги, 6 дней расписания и 4 блока контента. Бэкап: `/home/vlad/backups/neon-cleanup-20261214-210341.json` (chmod 600). Локальные `api/local.db` и `api/doctorlor.db` уже были чистыми.
Зачем: пользователь попросил удалить все тестовые записи и очистить базу перед передачей демо.
Файлы: Neon `appointments`, `consent_logs`, `notification_logs`, `audit_logs`, `login_attempts`, `admin_users`; `docs/CHANGELOG.md`, `docs/TASKS.md`.
Проверка: `select count(*)` по таблицам Neon → appointments 0, consent_logs 0, notification_logs 0, schedule_exceptions 0, audit_logs 0, login_attempts 0, admin_users 1 (`lyzlov`), services 32, schedule_templates 6, site_contents 4.


### 2026-12-14 — T-032 — .docx-документация и сообщение ИТ-специалисту

Что: подготовлена техническая документация `/home/vlad/Доктор-ЛОР_техническая-документация.docx` (резюме, ссылки и доступы, стек, как всё работает, полная карта кода по файлам, БД, безопасность, деплой, smoke-check, чек-лист приёмки, риски, 20 вопросов для уточнения, приложение с готовым сообщением) и отдельный текст сообщения `/home/vlad/Доктор-ЛОР_сообщение-ИТ-специалисту.txt` со всеми ссылками и доступами к демо.
Зачем: передать демо техническому специалисту и владельцу в одном понятном документе.
Файлы: `/home/vlad/Доктор-ЛОР_техническая-документация.docx`, `/home/vlad/Доктор-ЛОР_сообщение-ИТ-специалисту.txt` (вне репозитория, содержат пароли — не коммитить).
Проверка: `.docx` открывается python-docx (232 абзаца, 42 таблицы, 20 вопросов Q1–Q20), zip-целостность OK; API 193 passed и web unit 119 passed перепроверены 14.12.2026; актуальные пароли/URL сверены с `~/.config/doctor-lor/deploy.env`.


### 2026-12-14 — T-007 — Деплой Vercel + Render + Neon

Что: Render-сервис `doctor-lor-api` создан и live; Vercel `doctor-lor-demo` задеплоен; Neon мигрирован и засеян; env Vercel/Render настроены; новые gate/admin пароли и secret path; публичный репозиторий `Vlad175cm/doctor-lor-demo` (без секретов).
Зачем: живое демо для проверки.
Файлы: `render.yaml`, env Vercel/Render (не в git), `docs/PROJECT.md`, `docs/TASKS.md`, `docs/DEPLOY.md`.
Проверка: `https://doctor-lor-api.onrender.com/health` → 200 ok; `/gate` → 200; gate API → 200; secret login → 200; `/admin` → 404; live booking create 201 → admin found → cancel 200; тестовая запись удалена. После очистки `/tmp/opencode` gate/admin-пароли, session secret и secret path перевыпущены и сохранены в `~/.config/doctor-lor/deploy.env`; админ-пароль обновлён в Neon, Vercel передеплоен, проверки повторены.


### 2026-12-14 — T-031 — GitHub, Neon и Vercel

Что: создан приватный GitHub-репозиторий `Vlad175cm/doctor-lor-demo`; миграции и seed применены к Neon; Vercel-проект `doctor-lor-demo` задеплоен на `https://doctor-lor-demo.vercel.app` с новыми env; gate пока 503 до Render.
Зачем: подготовить демо-деплой Vercel + Render + Neon.
Файлы: git-репозиторий, `render.yaml`, env Vercel (не в git).
Проверка: `https://doctor-lor-demo.vercel.app/gate` → 200 (HTML), `/api/gate` → 503 ожидаемо без API; Neon 32 услуги/1 owner.


### 2026-12-14 — T-029 — Документация и очистка базы

Что: написаны CODE_GUIDE, ADMIN_GUIDE, DATABASE, обновлён DEPLOY/README; локальная база очищена от тестовых записей, `ivanova`, исключений и аудита, оставлен `lyzlov`; бэкап в `/tmp/opencode`.
Зачем: передать проект ИТ-специалисту и владельцу, подготовить деплой.
Файлы: `docs/CODE_GUIDE.md`, `docs/ADMIN_GUIDE.md`, `docs/DATABASE.md`, `docs/DEPLOY.md`, `README.md`, `render.yaml`.
Проверка: локальная БД — 0 записей, 1 пользователь `lyzlov`, 32 услуги; API health ok.


### 2026-12-14 — T-028 — Убран баннер «Сайт в разработке»

Что: удалён `DevBanner` из root layout; gate h1 заменён на «Вход на сайт»; фраза «Сайт в разработке» больше не появляется в публичном UI.
Зачем: пользователь просит убрать баннер сверху страниц и админки.
Файлы: `web/app/layout.tsx`, `web/app/gate/page.tsx`, `web/components/dev-banner.tsx` (удалён), `web/tests/gate.spec.ts`, `web/tests/public.spec.ts`.
Проверка: typecheck/lint/build; 119 unit; gate+public E2E 27 passed; `grep` по HTML gate → 0.


### 2026-12-14 — T-027 — Редактирование и удаление администраторов

Что: owner-only `PATCH`/`DELETE /admin/users/{id}`; в админке — «Изменить» (логин, новый пароль, роль, активность) и «Удалить» с подтверждением; защита от удаления себя/последнего owner, пароль только хешем, аудит.
Зачем: владелец должен управлять доступами без правки БД.
Файлы: `api/app/routers/admin.py`, `api/app/admin_schemas.py`, `api/tests/test_admin.py`, `web/app/admin/(panel)/users-client.tsx`, `web/lib/admin-types.ts`, `web/tests/admin.spec.ts`.
Проверка: API 193 passed; web 119 unit; admin E2E 26 passed; live create→edit→login→delete.


### 2026-12-14 — T-025 — 24-часовое время в админке

Что: нативные `type=time` заменены на `TimeInput` с `ЧЧ:ММ`; шаблон недели, календарь и перенос записей больше не показывают AM/PM.
Зачем: русский 24-часовой формат по требованию пользователя.
Файлы: `web/components/admin/time-input.tsx`, `app/admin/(panel)/schedule-client.tsx`, `calendar-client.tsx`, `appointments-client.tsx`, `tests/admin.spec.ts`.
Проверка: admin E2E `schedule time fields` → 1 passed; inputs type=text, placeholder `ЧЧ:ММ`, no AM/PM.

### 2026-12-14 — T-026 — Все записи по умолчанию

Что: страница «Записи» без фильтра показывает все записи, а не только сегодня; тестовые записи пользователя видны.
Зачем: пользователь не находил записи на 15 и 18 декабря.
Файлы: `app/admin/(panel)/appointments/page.tsx`, `appointments-client.tsx`.
Проверка: dashboard upcoming=2; API `/admin/appointments` возвращает обе записи.


### 2026-12-14 — T-021 — Админ-панель и секретный вход

Что: админка с login, прокси, dashboard, календарём, записями, расписанием, услугами, контентом, уведомлениями, пользователями и аудитом; `/admin` → 404, вход только по `ADMIN_ENTRY_PATH`; JWT в HttpOnly cookie, внутренний токен, rate limit, audit.
Зачем: скрытое управление записями и контентом без публичной ссылки.
Файлы: `web/app/admin/`, `web/app/api/admin/`, `web/lib/admin*.ts`, `web/components/admin/`, `web/proxy.ts`, `web/tests/admin.spec.ts`.
Проверка: 39 admin/gate/a11y E2E, 112 unit, build; локальный вход `lyzlov` и реальная запись через API.

### 2026-12-14 — T-024 — Публичные страницы читают API

Что: главная, `/uslugi`, `/kontakty` берут контент и услуги из `/public/content` и `/public/services` с static fallback; правки админки и цены видны на сайте.
Зачем: админка реально управляет контентом и прайсом.
Файлы: `web/lib/public-data.ts`, `web/app/(site)/page.tsx`, `web/app/(site)/uslugi/page.tsx`, `web/app/(site)/kontakty/page.tsx`, `web/components/services-catalog.tsx`, `web/lib/api.ts`, `web/next.config.ts`.
Проверка: 109 unit, build, edit→public E2E.


### 2026-12-14 — T-021 — Секретный вход в админку

Что: админка перенесена за `ADMIN_ENTRY_PATH` из серверного env; прямой `/admin` и `/admin/*` отдают 404, секретный путь переписывается в `/admin` с сохранением query и внутренней HMAC-меткой; login/logout/nav/redirects используют секретную базу; публичные шапка, подвал, карта сайта и поиск ссылок на админку не содержат.
Зачем: обычный посетитель не должен находить панель, при этом URL-секрет не заменяет пароль и JWT.
Файлы: `web/proxy.ts`, `web/lib/admin-path.ts`, `web/lib/admin.ts`, `web/lib/admin-client.ts`, `web/components/admin/admin-shell.tsx`, `web/app/admin/`, `web/.env.example`, `web/tests/admin.spec.ts`, `web/tests/gate.spec.ts`.
Проверка: typecheck/lint/build; `npx playwright test tests/admin.spec.ts tests/gate.spec.ts` → 23 passed; full Playwright → 69 passed, 2 skipped, 1 flaky a11y-тест прошёл при повторе.

### 2026-12-14 — T-024 — Публичные страницы читают API

Что: главная, `/uslugi` и `/kontakty` берут контент и услуги из `/public/content` и `/public/services` с static fallback; правки админки и цены теперь видны на сайте.
Зачем: админка должна реально управлять контентом и прайсом, а не писать в мёртвую таблицу.
Файлы: `web/lib/public-data.ts`, `web/app/(site)/page.tsx`, `web/app/(site)/uslugi/page.tsx`, `web/app/(site)/kontakty/page.tsx`, `web/components/services-catalog.tsx`, `web/lib/api.ts`, `web/next.config.ts`.
Проверка: 109 unit, build, `playwright.public-data.config.ts` → 2 passed.


### 2026-12-14 — T-020 — Онлайн-форма записи

Что: реальная `/zapis` вместо заглушки: взрослый/ребёнок, первичный/повторный, даты на 30 дней без воскресений, слоты из API, данные, согласия, подтверждение; server-side прокси `/api/public/*` с внутренним токеном; 409/422/503.
Зачем: дать пациентам онлайн-запись, а не только телефон.
Файлы: `web/app/(site)/zapis/page.tsx`, `web/components/booking-form.tsx`, `web/app/api/public/[...path]/route.ts`, `web/lib/booking.ts`, `web/tests/booking.spec.ts`.
Проверка: typecheck/lint/build; 57 unit; `npx playwright test tests/booking.spec.ts` → 6 passed; API create/cancel вручную.


### 2026-12-13 — T-022 — Адрес без помещения

Что: публичный адрес и API seed переведены на «ул. Ростовская, 6» без «помещение 7».
Зачем: требование пользователя; публичный сайт должен показывать короткий адрес.
Файлы: `web/lib/content.ts`, `web/app/(site)/kontakty/page.tsx`, `api/app/seed.py`, `docs/plans/2026-12-13-doctor-lor-questions.md`.
Проверка: `grep -R "помещ" web api` → пусто; web typecheck/unit/build; API 162 passed.


### 2026-12-13 — T-019 — «Кабинет», ЯГМА 1997–2003, стаж 24 года

Что: публичный сайт и API seed переведены с «клиники» на «кабинет»; образование ЯГМА 1997–2003; стаж 24 года; на главной добавлен отдельный блок «Врач принимает взрослых и детей с первого месяца жизни»; в hero статы «Стаж 24 года / Кабинет с 2011 / Прайс 32 позиции».
Зачем: соответствовать фактическому позиционированию и формулировкам пользователя.
Файлы: `web/app/`, `web/components/`, `web/lib/content.ts`, `api/app/seed.py`, `api/tests/test_admin.py`.
Проверка: `npm run typecheck` → 0; `npm run test:unit` → 37 passed; `npm run build` → 0; Playwright → 29 passed; `APP_ENV=test pytest api/tests -q` → 162 passed.

### 2026-12-13 — T-016 — Контент и дизайн по фидбеку

Что: убраны демо-дисклеймеры, рейтинги/отзывы Яндекса, обед, «24 кода»; дети переведены на «с 1 месяца»; на главной одно фото ниже hero; страница услуг получила тёмно-бирюзовый hero и стеклянную панель фильтра без карточек 4/4/24.
Зачем: сайт должен выглядеть как рабочий, а не как демо, и соответствовать фактическому приёму детей.
Файлы: `web/app/`, `web/components/`, `web/lib/content.ts`, `web/tests/`.
Проверка: `npm run test:unit` → 37 passed; `npm run typecheck` → 0; `npm run build` → 0; SSR-смоук: на главной одно фото, на `/uslugi` 32 карточки и нет запрещённых строк.

### 2026-12-13 — T-018 — API: миграция 0002 и возраст 1 месяц

Что: миграция 0002 безопасно обновляет заполненную SQLite, сохраняет closed-исключения и partial unique index; добавлены downgrade-тест и проверка индекса; возраст ребёнка — 1 календарный месяц.
Зачем: закрыть ревью и привести правило приёма к фактическому.
Файлы: `api/alembic/versions/0002_consent_granted_price_snapshot.py`, `api/app/routers/public.py`, `api/tests/test_migrations.py`, `api/tests/test_booking.py`, `api/app/config.py`.
Проверка: `APP_ENV=test pytest api/tests -q` → 129 passed; migration tests → 4 passed.

### 2026-12-13 — T-015 — Удалён literal пароля из документации

Что: из `docs/CHANGELOG.md` убрано упоминание реального демо-пароля; проверено, что literal не коммитился и не уходил в push.
Зачем: правило «пароль только в env»; иначе при будущем push пароль попал бы в историю.
Файлы: `docs/CHANGELOG.md`, `docs/DECISIONS.md`.
Проверка: `grep -R` по репозиторию без `.env` → пусто; `git log --all -S` → пусто.

### 2026-12-13 — T-012 — Web Task 7–8: фиксы после ревью

Что: API-backed rate limit gate с trusted IP и fail-closed, контраст AA, локальный Onest, сурдолог без онлайн-CTA, client-safe модуль цен, усиленные тесты, aria/focus, проверка секретов.
Зачем: закрыть замечания ревью до локальной проверки.
Файлы: `web/`.
Проверка: `npm run test:unit` → 21 passed; `npm run typecheck` → 0; `npm run build` → 0; Playwright → 22 passed (отчёт implementer); axe color-contrast → 0 violations.

### 2026-12-13 — T-014 — Деплой заблокирован до локальной проверки

Что: зафиксировано правило: сначала локальный запуск web+api, пользователь тестирует; Vercel/Render/Neon не трогаем до явной фразы «всё супер, деплой на сервер».
Зачем: не фиксировать сырую версию в облаке и не тратить ресурсы до ручной проверки.
Файлы: `docs/DECISIONS.md`, `docs/TASKS.md`, `docs/plans/2026-12-13-doctor-lor-demo.md`, `docs/PROJECT.md`.
Проверка: `grep -n "деплой на сервер" docs/DECISIONS.md docs/TASKS.md` → правило на месте.

### 2026-12-13 — T-013 — API Task 3–4: слоты и запись

Что: движок слотов (обед, исключения, cutoff/горизонт, 10-мин шаг, пересечения), публичный API записи, согласия, mock-журнал уведомлений, внутренний токен, 47 новых тестов.
Зачем: получить рабочий сценарий онлайн-записи до админки и UI.
Файлы: `api/app/slots.py`, `api/app/deps.py`, `api/app/notifications.py`, `api/app/schemas.py`, `api/app/routers/public.py`, `api/app/main.py`, `api/tests/test_slots.py`, `api/tests/test_booking.py`, `Makefile`.
Проверка: `APP_ENV=test pytest api/tests -q` → `68 passed`.

### 2026-12-13 — T-012 — Web Task 7–8: Next.js, gate и публичные страницы

Что: создан Next.js 16 + React 19 + Tailwind 4, дизайн-токены, серверный gate с HMAC-cookie, 32 услуги, главная/врач/услуги/контакты/информация/поиск/карта сайта, панель для слабовидящих, noindex.
Зачем: получить публичную часть демо и закрыть её паролем до передачи ИТ-специалисту.
Файлы: `web/`.
Проверка: `npm run typecheck` → 0; `npm run build` → 0; Playwright → 18 passed (по отчёту implementer); проверка на реальный пароль в `web/` → пусто.

### 2026-12-13 — T-010 — API Task 1–2 одобрен после трёх ревью

Что: каркас FastAPI, 12 моделей, Alembic, идемпотентный seed (32 позиции / 24 кода), fail-closed конфиг, partial unique index, `Service.slug`/`seed_managed`, health-check и 21 тест.
Зачем: получить надёжную основу для записи, админки и деплоя.
Файлы: `api/`, `Makefile`, `README.md`, `.env.example`, `docker-compose.yml`, `.gitignore`.
Проверка: `APP_ENV=test pytest api/tests -q` → `21 passed`; ревьюер → `VERDICT: APPROVE`.

### 2026-12-13 — T-005 — Настроены Vercel/Neon и создан проект Neon

Что: авторизованы Vercel CLI (`vlad175cm`) и Neon CLI (`vlad175cm@proton.me`); создан Neon-проект `doctor-lor-demo` (Postgres 16, `aws-eu-central-1`, ID `curly-credit-89750183`); строка подключения сохранена только в локальный `.env`.
Зачем: подготовить инфраструктуру для демо-деплоя Vercel + Render + Neon.
Файлы: `.env` (не в git), `.neon`, `docs/PROJECT.md`, `docs/TASKS.md`.
Проверка: `npx neonctl me` → `vlad175cm`; `npx neonctl projects list` → `doctor-lor-demo`; `npx vercel whoami` → `vlad175cm`.

### 2026-12-13 — T-004 — Написан план демо-версии

Что: зафиксированы ответы по демо, выбрана схема Vercel + Render + Neon, написан план из 12 задач с тестами, безопасностью, деплоем и передачей ИТ-специалисту.
Зачем: до кода согласовать границы демо, gate, админку, mock-уведомления и способ проверки.
Файлы: `docs/plans/2026-12-13-doctor-lor-demo.md`, `docs/plans/2026-12-13-doctor-lor-questions.md`, `docs/PROJECT.md`, `docs/TASKS.md`, `docs/DECISIONS.md`.
Проверка: `ls docs/plans` → два файла; `grep -c '^### Task' docs/plans/2026-12-13-doctor-lor-demo.md` → 12.

### 2026-12-13 — T-001 — Исследованы материалы и собран опросник

Что: разобраны прайс, логотип, фото, дизайн-референс, текущий сайт и требования 118н / ПП РФ № 659 / 152-ФЗ; создан опросник на 92 вопроса.
Зачем: зафиксировать неизвестные до проектирования и не переделывать модель данных, юридические тексты и интеграции после кода.
Файлы: `docs/plans/2026-12-13-doctor-lor-questions.md`, `docs/PROJECT.md`, `docs/TASKS.md`, `docs/DECISIONS.md`.
Проверка: `grep -c '^### Q' docs/plans/2026-12-13-doctor-lor-questions.md` → 92; `grep -c '^Ответ:' ...` → 92.
