# Доктор ЛОР — демо-версия сайта

Демо-версия нового сайта ЛОР-клиники «Доктор ЛОР» в Переславле-Залесском:
публичные страницы, онлайн-запись на консультации и админка.

> Это демо, а не продакшен. Реальные персональные данные пациентов вводить
> нельзя. Уведомления выключены и пишутся только в mock-журнал. Пароли и
> токены живут в переменных окружения и не коммитятся.

## Что уже готово

- `api/` — FastAPI + SQLAlchemy 2.0 + Alembic.
- Модели: админ, врач, категории и услуги, расписание, записи, согласия,
  журнал уведомлений, контент, аудит, попытки входа.
- `GET /health` — проверяет соединение с БД (`SELECT 1`) и отдаёт 503, если
  БД недоступна.
- Seed: врач Лызлов Василий Михайлович, полный прайс из приложения A
  (32 позиции, 24 уникальных кода), расписание пн–сб с обедом 13:00–13:15,
  админ `lyzlov` с argon2-хешем, базовый контент сайта.
- `web/` — следующий этап, пока не создан.

## Структура

```text
api/
  app/                config, db, models, main, seed
  alembic/            миграции
  tests/              pytest, SQLite в памяти
  requirements.txt    runtime-зависимости
  requirements-dev.txt  runtime + pytest/httpx
  Dockerfile          non-root
docker-compose.yml      необязательный локальный PostgreSQL
Makefile
.env.example
```

## Требования

- Python 3.12
- [uv](https://docs.astral.sh/uv/)
- Docker — только если нужен локальный PostgreSQL вместо SQLite

## Быстрый старт без Docker (SQLite)

```bash
uv venv --python 3.12 .venv
. .venv/bin/activate
uv pip install -r api/requirements-dev.txt

export APP_ENV=development   # без этого API считает окружение production
cd api
alembic upgrade head
export DEMO_ADMIN_PASSWORD='придумайте-пароль'
python -m app.seed
uvicorn app.main:app --reload
```

`DEMO_ADMIN_PASSWORD` обязателен: фиксированного пароля в коде нет, без него
seed завершается с ненулевым кодом и подсказкой. В БД попадает только
argon2-хеш (`$argon2id$...`).

Проверка:

```bash
curl http://127.0.0.1:8000/health
# {"status":"ok","db":"ok"}
```

По умолчанию используется SQLite-файл `api/doctorlor.db` (в git не попадает).
Seed не создаёт таблицы: сначала нужен `alembic upgrade head`, иначе он
завершится с ошибкой и напомнит про миграции. Повторный запуск seed обновляет
демо-данные, а не создаёт дубликаты: услуги ищутся по `slug`, а деактивируются
только услуги, созданные самим seed (`seed_managed=True`). Услуги, добавленные
вручную через админку, повторный seed не выключает.

## Необязательный PostgreSQL в Docker

```bash
export POSTGRES_PASSWORD='локальный-пароль'
make dev    # docker compose up -d db; порт слушает только 127.0.0.1:5432

export DATABASE_URL="postgresql+psycopg://doctorlor:${POSTGRES_PASSWORD}@localhost:5432/doctorlor"
cd api
alembic upgrade head
DEMO_ADMIN_PASSWORD='придумайте-пароль' python -m app.seed
```

`docker-compose.yml` не содержит дефолтного пароля: `POSTGRES_PASSWORD` обязан
быть задан (например, в локальном `.env`, который не коммитится). `make down`
подставляет `.env.example`, поэтому работает и без `POSTGRES_PASSWORD` в
шелле. Docker и PostgreSQL не обязательны: тесты и seed работают на SQLite.

## Переменные окружения

Список переменных — в `.env.example`. API не читает `.env` автоматически:
локально экспортируйте переменные в окружение, а на хостинге задайте их в
env-панели. Сам `.env` в git не попадает.

| Переменная | Назначение |
|---|---|
| `APP_ENV` | `production` (по умолчанию, fail closed) или явно `development` локально |
| `DATABASE_URL` | Строка подключения SQLAlchemy; по умолчанию локальный SQLite |
| `API_INTERNAL_TOKEN` | Токен между Next.js и FastAPI (закрытый API) |
| `JWT_SECRET` | Подпись JWT админки |
| `DEMO_ADMIN_USERNAME` | Логин админа, по умолчанию `lyzlov` |
| `DEMO_ADMIN_PASSWORD` | Обязателен для seed; хранится только argon2-хеш |
| `NOTIFICATIONS_ENABLED` | В демо всегда `false` |
| `TIMEZONE` | Часовой пояс, по умолчанию `Europe/Moscow` |
| `POSTGRES_PASSWORD` | Пароль локального Docker PostgreSQL (обязателен для `make dev`) |

Схемы `postgres://` и `postgresql://` автоматически приводятся к
`postgresql+psycopg://`.

При `APP_ENV=production` API проверяет конфигурацию на старте и падает с
понятной ошибкой, если `DATABASE_URL` указывает на SQLite или
`API_INTERNAL_TOKEN` / `JWT_SECRET` пустые либо равны dev-заглушкам. Если
`APP_ENV` не задан, окружение считается production: локальный запуск обязан
явно выставить `APP_ENV=development`.

## Тесты

```bash
cd api
pytest tests -q
```

или из корня:

```bash
make test
```

Тесты поднимают изолированный SQLite в памяти, создают схему через
`Base.metadata.create_all` и подменяют `get_db`. Docker и PostgreSQL не нужны.
`api/requirements-dev.txt` содержит runtime-зависимости плюс pytest и httpx.

## Миграции

```bash
cd api
alembic upgrade head       # применить
alembic downgrade base     # откатить всё
alembic check              # проверить, что модели и миграции совпадают
```

URL для Alembic берётся из `DATABASE_URL` (см. `api/alembic/env.py`).

> Миграция `0001_initial.py` перегенерирована до первого деплоя (в неё
> добавлена колонка `services.seed_managed`); развёрнутых БД ещё нет. Если
> локальный `api/doctorlor.db` остался от более раннего запуска, удалите его и
> выполните `alembic upgrade head` заново — в старом файле нет новой колонки.

## Ограничения демо

- Только вымышленные пациенты и телефоны; реальные ПДн не вводить.
- SMS, email, MAX и Telegram не отправляются; включён только mock-журнал.
- Онлайн-запись — только на консультации; процедуры бронируются через
  администратора или по телефону.
- Vercel + Render + Neon — не российская инфраструктура. Для продакшена нужен
  переезд в РФ и юридическая проверка документов.
- Юридические тексты и согласия — черновики, требуют проверки юристом.

Подробности: `docs/PROJECT.md`, `docs/DECISIONS.md` и
`docs/plans/2026-12-13-doctor-lor-demo.md`.
