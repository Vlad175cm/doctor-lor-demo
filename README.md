# Доктор ЛОР — сайт и админка

Живое демо: `https://doctor-lor-demo.vercel.app` (доступ по паролю; API — `https://doctor-lor-api.onrender.com`).

Демо-версия нового сайта ЛОР-кабинета «Доктор ЛОР» в Переславле-Залесском:
публичные страницы, онлайн-запись на консультации, скрытая админка, mock-журнал уведомлений.

> Это демо, а не продакшен. Реальные персональные данные пациентов вводить нельзя.
> SMS/email/MAX не отправляются. Vercel/Render/Neon — не российская инфраструктура.
> Для продакшена нужен переезд в РФ и юридическая проверка документов.

## Что готово

- `web/` — Next.js 16, React 19, Tailwind 4: главная, врач, услуги, запись, информация, контакты, поиск, карта сайта.
- `api/` — FastAPI, SQLAlchemy 2, Alembic, PostgreSQL/SQLite: слоты, запись, согласия, контент, auth, админ-API.
- Онлайн-запись: взрослый/ребёнок, первичный/повторный, 30 дней, слоты, согласия, подтверждение.
- Админка: dashboard, календарь, записи, расписание, услуги и цены, контент, уведомления, пользователи, аудит.
- Скрытый вход: `/admin` → 404; только `ADMIN_ENTRY_PATH` из env.
- 24-часовое время в админке; все записи по умолчанию; редактирование/удаление администраторов.
- Тесты: API 193, web 119 unit, 70+ E2E.

## Документация

| Файл | Что внутри |
|---|---|
| `docs/CODE_GUIDE.md` | стек, структура, где что менять, API, страницы, тесты |
| `docs/ARCHITECTURE.md` | схема запросов, безопасность, поток записи |
| `docs/DATABASE.md` | таблицы, очистка тестовых данных, бэкапы, Neon |
| `docs/ADMIN_GUIDE.md` | простая инструкция для владельца |
| `docs/DEPLOY.md` | Vercel + Render + Neon, env, миграции, seed, откат |
| `docs/REVIEW.md` | чек-лист для ИТ-специалиста |
| `docs/PROJECT.md` | текущее состояние |
| `docs/DECISIONS.md` | принятые решения |
| `docs/TASKS.md` | задачи |
| `docs/CHANGELOG.md` | история изменений |

## Быстрый старт локально

Требования: Python 3.12 + `uv`, Node 20+, npm.

```bash
cd /home/vlad/doctor-lor-13.12.2026
set -a && . ./.env && set +a

# API на SQLite
uv venv --python 3.12 .venv 2>/dev/null || true
. .venv/bin/activate
uv pip install -r api/requirements-dev.txt

cd api
export APP_ENV=development
export DATABASE_URL="sqlite+pysqlite:///./local.db"
alembic upgrade head
DEMO_ADMIN_PASSWORD='...' python -m app.seed
API_INTERNAL_TOKEN='...' JWT_SECRET='...' uvicorn app.main:app --host 127.0.0.1 --port 8000
```

В другом терминале:

```bash
cd web
npm install
API_BASE_URL=http://127.0.0.1:8000 API_INTERNAL_TOKEN='...' \
  RATE_LIMIT_MODE=api DEMO_PASSWORD='...' DEMO_SESSION_SECRET='...' \
  ADMIN_ENTRY_PATH=/your-secret-path \
  npm run dev -- --port 3300
```

Открыть `http://localhost:3300/gate`, ввести gate-пароль. Админка — по секретному
пути из `ADMIN_ENTRY_PATH`, логин `lyzlov`.

## Тесты

```bash
# API
. .venv/bin/activate
APP_ENV=test pytest api/tests -q

# Web
cd web
npm run typecheck
npm run lint
npm run test:unit
npm run build
PLAYWRIGHT_CHROME_PATH=/tmp/opencode/doctor-lor-chrome/chrome-linux64/chrome \
  npx playwright test --trace off
```

## Деплой

- Vercel — `web/`
- Render — `api/`, `render.yaml`
- Neon — PostgreSQL

Полные шаги: `docs/DEPLOY.md`.

## Безопасность

- Секреты только в env; `.env`, `web/.env.local`, `api/local.db` — gitignored.
- Gate-cookie HttpOnly, HMAC; админ-JWT HttpOnly; API закрыт `X-Internal-Token`.
- `/admin` 404; секретный путь не публикуется.
- Rate limit 5/10 минут; noindex/robots disallow.
- Демо, не продакшен.
