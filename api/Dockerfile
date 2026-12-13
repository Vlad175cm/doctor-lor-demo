FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Приложение не работает под root.
RUN groupadd --system app && useradd --system --gid app --create-home app

COPY --chown=app:app app ./app
COPY --chown=app:app alembic ./alembic
COPY --chown=app:app alembic.ini ./

# /app должен быть доступен на запись: dev-конфигурация по умолчанию
# использует SQLite-файл ./doctorlor.db. Production работает на PostgreSQL.
RUN chown -R app:app /app

USER app

EXPOSE 8000

# Render передаёт порт в $PORT; локально работает 8000.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
