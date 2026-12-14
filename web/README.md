# Доктор ЛОР — демо-сайт (web)

Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS 4) для демо-версии клиники
«Доктор ЛОР» в Переславле-Залесском.

## Запуск

```bash
npm install
cp .env.example .env.local
# DEMO_PASSWORD — минимум 8 символов
# DEMO_SESSION_SECRET — минимум 32 символа, случайная строка
npm run dev                  # http://localhost:3000
```

Пароль в `.env.local` не коммитится. В демо не следует вводить реальные персональные данные.
Пустые значения и плейсхолдеры из `.env.example` gate отклоняет.

## Проверка

```bash
npm run test:unit
npm run typecheck
npm run lint
npm run build
npx playwright install chromium
DEMO_PASSWORD=testpass \
DEMO_SESSION_SECRET=test-secret-0123456789abcdef0123456789abcdef \
RATE_LIMIT_MODE=memory \
npm run test:e2e
```

Playwright сам поднимает dev-сервер на `http://localhost:3100` и передаёт те же значения
(см. `playwright.config.ts`). E2E также запускает минимальный mock API на
`http://127.0.0.1:3201` (`tests/mock-admin-api.mjs`): он отвечает на серверный
`/admin/me` для проверки сессии и намеренно отдаёт 503 для `/public/*`, чтобы
публичный proxy оставался на fail-closed пути. Если Chromium установлен в
нестандартном месте, укажите `PLAYWRIGHT_CHROME_PATH=/path/to/chrome`.

## Админ-панель

- Вход доступен только по секретному пути из `ADMIN_ENTRY_PATH` (server-only,
  не `NEXT_PUBLIC_*`); `/admin` и `/admin/*` всегда отвечают 404.
- В `.env.example` стоит плейсхолдер `/change-me-panel`; для реального окружения
  задайте свой путь. Тесты используют `/test-admin-entry` и не содержат
  production-значения.
- Сессия — HttpOnly cookie `admin_token` с JWT FastAPI. Cookie удаляется, когда
  FastAPI отвечает 401 (истёкший/отозванный токен), поэтому логин не зацикливается.

## Что внутри

- `/gate` — парольный экран; сессионная HttpOnly cookie `demo_access` с HMAC-подписью
  и 8-часовым сроком внутри токена.
- Rate limit: 5 ошибок за 10 минут. IP берётся только из `x-real-ip` или
  `x-vercel-forwarded-for`, хешируется HMAC-SHA256. В dev/test — bounded in-memory Map,
  в production — `POST ${API_BASE_URL}/internal/attempts` с `X-Internal-Token`.
  При недоступном API production возвращает 503 и не выдаёт cookie.
  Доверие к `x-real-ip` включается только на Vercel (`VERCEL=1`) или при явном
  `TRUSTED_PROXY_IP=1` за reverse proxy. Иначе заголовок игнорируется, а
  `/api/public` не отправляет `X-Client-IP` — FastAPI берёт адрес TCP-соединения.
- `/api/public/*` — server-side proxy к FastAPI: сохраняет путь и query, отклоняет
  `..`/пустые сегменты, лимитирует POST до 64 KiB, не следует upstream-редиректам,
  форвардит 201/409/503 и заголовки `X-Internal-Token`/`X-Client-IP`/`X-Client-User-Agent`.
- `/`, `/vrach`, `/uslugi`, `/zapis`, `/informaciya`, `/informaciya/[slug]`,
  `/kontakty`, `/karta-sajta`, `/poisk` — публичные страницы на статическом контенте.
- `proxy.ts` — Next.js 16 переименовал middleware в proxy; все маршруты, кроме gate,
  статики и `/api/gate`, закрыты.
- `robots.txt` и metadata `noindex, nofollow`; аналитики нет.
- Onest подключён локально через `@fontsource-variable/onest`; сборка не ходит в Google Fonts.

## Production-mode E2E

Обычный `npm run test:e2e` запускает dev-сервер с `RATE_LIMIT_MODE=memory`. Для проверки
production-сборки нужен mock или запущенный Task 5 API: `next start` с `RATE_LIMIT_MODE=api`,
`API_BASE_URL` и `API_INTERNAL_TOKEN`. Без доступного API gate обязан отвечать 503 — это
ожидаемое fail-closed поведение, а не баг. Отдельного production E2E-скрипта нет, потому что
контракт limiter появится в Task 5.

## Структура

```text
app/(site)/            публичные страницы
app/gate/              парольный экран
app/api/gate/          проверка пароля, rate limit и cookie
components/            шапка, подвал, каталог услуг, панель доступности
lib/content.ts         серверный контент: 32 позиции, документы, контакты
lib/format.ts          клиент-безопасные подписи и форматирование цен
lib/gate.ts            HMAC-токен demo_access
lib/gate-config.ts     валидация DEMO_PASSWORD / DEMO_SESSION_SECRET
lib/rate-limit.ts      trusted IP, HMAC IP-хеш, memory/API limiter
proxy.ts               защита маршрутов
tests/                 Playwright: gate, публичные страницы, axe contrast
```

Изображения: `public/images/logo.jpg` (оригинал), `public/images/logo-mark.jpg`
(обрезанный логотип для интерфейса), `public/images/doctor.webp` (WebP, quality 95).
Favicon собран из логотипа.
