# Деплой: Vercel + Render + Neon

## Демо сейчас

- Сайт: `https://doctor-lor-demo.vercel.app`
- API: `https://doctor-lor-api.onrender.com`
- БД: Neon `doctor-lor-demo`
- Доступы и секретный путь админки: только в env и `~/.config/doctor-lor/deploy.env` (не в git).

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
cd /home/vlad/doctor-lor-13.12.2026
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
| `NOTIFICATIONS_ENABLED` | `false` |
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

- Vercel: `DEMO_PASSWORD`, `DEMO_SESSION_SECRET`, `API_INTERNAL_TOKEN`, `ADMIN_ENTRY_PATH`.
- Render: `DATABASE_URL`, `API_INTERNAL_TOKEN`, `JWT_SECRET`, `DEMO_ADMIN_PASSWORD`.
- Neon: connection string только в Render env.
- Локально: `.env`, `web/.env.local` — gitignored.
- После смены `DEMO_SESSION_SECRET` старые gate-cookie и HMAC-rewrite перестают работать; после смены `JWT_SECRET` старые админ-сессии отзываются.
- После смены `ADMIN_ENTRY_PATH` старый путь перестаёт работать после redeploy.

## 7. Откат

- Vercel → Deployments → предыдущий → Promote.
- Render → Rollback.
- Neon: для демо можно пересоздать БД/проект; миграции вперёд не откатывать без бэкапа.
- Пароль/путь: сменить env и redeploy.
- Если секрет попал в git: удалить из истории, сменить все секреты, перевыпустить cookie/JWT.

## 8. Ограничения демо

- Нет реальных SMS/email/MAX; только mock.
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
