SHELL := /bin/bash

PYTHON_VERSION ?= 3.12
VENV ?= .venv
BIN := $(VENV)/bin
API_DIR := api

# Локальные api/seed-цели по умолчанию работают в development, чтобы
# `make api` и `make seed` не падали на production-guard с SQLite.
# Переопределение: `APP_ENV=production make seed` (env побеждает ?=).
APP_ENV ?= development
export APP_ENV

.DEFAULT_GOAL := help

.PHONY: help venv install test seed migrate api dev down

help:
	@echo "make setup    — создать .venv (Python $(PYTHON_VERSION)) и поставить зависимости для разработки"
	@echo "make test     — pytest на SQLite, Docker не нужен"
	@echo "make seed     — применить миграции и заполнить БД демо-данными"
	@echo "               требуется DEMO_ADMIN_PASSWORD (фиксированного пароля нет)"
	@echo "make migrate  — alembic upgrade head"
	@echo "make api      — запустить FastAPI на http://127.0.0.1:8000"
	@echo "make dev      — поднять локальный PostgreSQL в Docker (необязательно)"
	@echo "make down     — остановить Docker PostgreSQL"
	@echo ""
	@echo "Docker и PostgreSQL не обязательны: тесты и seed работают на SQLite."

venv:
	uv venv --python $(PYTHON_VERSION) $(VENV)

install: venv
	uv pip install --python $(BIN)/python -r $(API_DIR)/requirements-dev.txt

setup: install

test:
	cd $(API_DIR) && ../$(BIN)/pytest tests -q

seed: migrate
	cd $(API_DIR) && ../$(BIN)/python -m app.seed

migrate:
	cd $(API_DIR) && ../$(BIN)/alembic upgrade head

api:
	cd $(API_DIR) && ../$(BIN)/uvicorn app.main:app --reload

dev:
	@echo "Docker не обязателен. Запускаю локальный PostgreSQL, если он нужен."
	@echo "Пароль задаётся через POSTGRES_PASSWORD (см. .env.example)."
	docker compose up -d db

down:
	docker compose --env-file .env.example down
