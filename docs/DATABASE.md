# База данных: структура, очистка, бэкапы

## 1. Где какая база

| Среда | База | Где |
|---|---|---|
| Локально | SQLite | `api/local.db` (gitignored) |
| Тесты API | SQLite in-memory/файл | создаётся pytest |
| Демо на сервере | PostgreSQL | Neon, проект `doctor-lor-demo` |
| Render | тот же Neon | `DATABASE_URL` в env |

Схема одна и та же; различия SQLite/PostgreSQL описаны в миграциях.

## 2. Основные таблицы

| Таблица | Что хранит |
|---|---|
| `doctors` | врач |
| `service_categories`, `services` | прайс, 32 позиции, 24 кода |
| `schedule_templates` | шаблон недели (6 дней, обед) |
| `schedule_exceptions` | закрытые дни/интервалы |
| `appointments` | записи |
| `consent_logs` | согласия ПД/напоминаний |
| `notification_logs` | журнал Telegram-уведомлений (и legacy mock-строки) |
| `telegram_bindings` | привязка телефон → Telegram chat_id, одноразовый токен (SHA-256), срок, согласие |
| `site_contents` | редактируемый контент |
| `admin_users` | администраторы |
| `login_attempts` | rate limit |
| `audit_logs` | аудит действий |

## 3. Что считается тестовыми данными

- записи с вымышленными именами (`Иванов`, `Тест...`);
- пользователи, созданные для проверки (`ivanova`, `test.operator`);
- исключения расписания, созданные для проверки;
- журналы уведомлений/согласий, аудит и попытки входа после тестов.

Не удаляй:
- `lyzlov` — реальный владелец;
- 32 услуги, врача, шаблон недели, контент — это демо-справочники;
- `legal.requisites` — реквизиты.

## 4. Очистка локальной SQLite

Сначала останови API, чтобы не было блокировки:

```bash
cd /home/vlad/doctor-lor-12.2026
# PID API лежит в /tmp/opencode/lor-api.pid, если запускали через наши команды
kill "$(cat /tmp/opencode/lor-api.pid)" 2>/dev/null || true

# Бэкап (не в git; *.db игнорируется)
mkdir -p /tmp/opencode
cp api/local.db "/tmp/opencode/local-$(date +%Y%m%d-%H%M%S).db"
```

Очистка через Python (sqlite3 CLI может быть не установлен):

```bash
cd /home/vlad/doctor-lor-12.2026
python3 - <<'PY'
import sqlite3
con = sqlite3.connect('api/local.db')
con.execute('PRAGMA foreign_keys=OFF')
for table in (
    'notification_logs', 'consent_logs', 'appointments',
    'schedule_exceptions', 'audit_logs', 'login_attempts',
    'telegram_bindings',
):
    con.execute(f'DELETE FROM {table}')
con.execute("DELETE FROM admin_users WHERE username <> 'lyzlov'")
con.commit()
print('appointments', con.execute('select count(*) from appointments').fetchone()[0])
print('users', list(con.execute('select id, username from admin_users')))
PY
```

Запустить API снова:

```bash
cd /home/vlad/doctor-lor-12.2026
set -a && . ./.env && set +a
export APP_ENV=development
export DATABASE_URL="sqlite+pysqlite:////home/vlad/doctor-lor-12.2026/api/local.db"
cd api
nohup ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 \
  > /tmp/opencode/lor-api.log 2>&1 &
curl -s http://127.0.0.1:8000/health
```

### Удалить только одного тестового пользователя

Лучше через админку: Пользователи → Удалить. Если через БД:

```bash
python3 - <<'PY'
import sqlite3
con=sqlite3.connect('api/local.db')
con.execute("DELETE FROM admin_users WHERE username = 'ivanova'")
con.commit()
PY
```

Нельзя удалять `lyzlov`, если он единственный owner: API/админка это блокируют.

### Полный сброс локальной базы

```bash
cd /home/vlad/doctor-lor-12.2026/api
rm -f local.db
export APP_ENV=development
export DATABASE_URL="sqlite+pysqlite:///./local.db"
../.venv/bin/alembic upgrade head
export DEMO_ADMIN_PASSWORD='...'   # пароль админа
../.venv/bin/python -m app.seed
```

Seed создаст 32 услуги, врача, расписание, контент и `lyzlov`.

## 5. Очистка Neon (демо на сервере)

Через Neon SQL Editor или Render Shell:

```sql
BEGIN;
DELETE FROM notification_logs;
DELETE FROM consent_logs;
DELETE FROM appointments;
DELETE FROM schedule_exceptions;
DELETE FROM audit_logs;
DELETE FROM login_attempts;
DELETE FROM telegram_bindings;
DELETE FROM admin_users WHERE username <> 'lyzlov';
COMMIT;
```

Проверка:

```sql
SELECT count(*) FROM appointments;
SELECT id, username, role, is_active FROM admin_users;
SELECT count(*) FROM services; -- 32
```

Полный сброс Neon (осторожно, удаляет всё):

```bash
# в Render Shell, из api/
alembic downgrade base
alembic upgrade head
DEMO_ADMIN_PASSWORD='...' python -m app.seed
```

Либо создать новый Neon branch/project и заново прогнать миграции/seed.

## 6. Бэкапы

- Локально: копия `api/local.db` в `/tmp` или `api/backups/` (добавь `api/backups/` в `.gitignore`, если хранишь в репо).
- Neon: встроенные бэкапы/Point-in-time restore на платформе; для демо достаточно.
- Перед очисткой всегда делай копию.
- Восстановление локально: остановить API, заменить `api/local.db` копией, запустить API.

## 7. Миграции

Актуальная голова — `0003_telegram_notifications` (Telegram-привязки, поля доставки, новые enum-значения). На Neon после деплоя кода: `cd api && alembic upgrade head`; проверить `alembic current`. Downgrade `0002` удаляет строки с новыми enum-значениями и таблицу `telegram_bindings` — только после бэкапа.

```bash
cd api
APP_ENV=development DATABASE_URL=... alembic upgrade head
APP_ENV=development DATABASE_URL=... alembic check
```

Не редактируй применённые миграции на сервере; для изменений создавай новую.

## 8. Тестовые данные

- В репозитории нет реальных пациентов.
- `seed` — только демо-справочники и `lyzlov`.
- Тестовые записи создаются через форму/админку и удаляются вручную.
- Для автоматических тестов используется отдельная SQLite, не `api/local.db`.

## 9. Частые вопросы

**Где пароль администратора?** В env `DEMO_ADMIN_PASSWORD` при seed; в БД только argon2-хеш.

**Можно ли удалить `lyzlov`?** Нет, если он последний owner; API вернёт 409. Сначала создай другого owner.

**Почему после очистки ID записей не с 1?** SQLite rowid может продолжаться; это не ошибка. Для полного сброса удали файл БД и заново примени миграции/seed.

**Как удалить тестовую запись?** Админка → Записи → Отменить/удалить (зависит от UI) или SQL `DELETE FROM appointments WHERE ...` с дочерними `consent_logs`/`notification_logs`.
