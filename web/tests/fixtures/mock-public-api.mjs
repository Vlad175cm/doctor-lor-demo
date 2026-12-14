import { createServer } from "node:http";

const port = Number(process.env.MOCK_API_PORT ?? 3212);
let failing = false;

const services = [
  {
    id: 1,
    slug: "pervichnaya-konsultaciya-vzroslaya",
    code: "B01.028.001",
    name: "Первичная консультация врача-оториноларинголога (взрослая)",
    price: 4321,
    duration_min: 45,
    is_bookable_online: true,
    category: { slug: "consultations", name: "Консультации" },
    sort_order: 2,
  },
  {
    id: 2,
    slug: "pervichnaya-konsultaciya-detskaya",
    code: "B01.028.001",
    name: "Первичная консультация врача-оториноларинголога (детская)",
    price: 1200,
    duration_min: 30,
    is_bookable_online: true,
    category: { slug: "consultations", name: "Консультации" },
    sort_order: 1,
  },
  {
    id: 3,
    slug: "povtornaya-konsultaciya",
    code: "B01.028.002",
    name: "Повторная консультация врача-оториноларинголога",
    price: 1000,
    duration_min: 20,
    is_bookable_online: true,
    category: { slug: "consultations", name: "Консультации" },
    sort_order: 3,
  },
  {
    id: 4,
    slug: "videovizualizaciya-lor-organov",
    code: "A03.08.004.003",
    name: "Видеовизуализация ЛОР-органов",
    price: 800,
    duration_min: 30,
    is_bookable_online: false,
    category: { slug: "diagnostics", name: "Диагностика" },
    sort_order: 1,
  },
  {
    id: 5,
    slug: "timpanometriya",
    code: "A12.25.007",
    name: "Тимпанометрия",
    price: 700,
    duration_min: 30,
    is_bookable_online: false,
    category: { slug: "diagnostics", name: "Диагностика" },
    sort_order: 2,
  },
  {
    id: 6,
    slug: "udalenie-sernoj-probki-odna-storona",
    code: "A16.25.007",
    name: "Удаление серной пробки с одной стороны",
    price: 1000,
    duration_min: 30,
    is_bookable_online: false,
    category: { slug: "procedures", name: "Процедуры" },
    sort_order: 9,
  },
];

const content = {
  "home.hero": {
    title: "Обновлённый заголовок главной",
    subtitle: "Обновлённый подзаголовок из админки.",
    primary_cta: "Записаться онлайн",
    secondary_cta: "Позвонить в кабинет",
  },
  contacts: {
    address: "152020, Ярославская обл., г. Переславль-Залесский, ул. Новая, д. 9",
    phones: ["+7 (900) 111-22-33"],
    email: "edited@example.ru",
    hours: "пн–пт 09:00–18:00, сб 10:00–14:00, вс — выходной",
  },
};

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);

  if (url.pathname === "/health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/__mode/fail") {
    failing = true;
    sendJson(response, 200, { failing });
    return;
  }

  if (url.pathname === "/__mode/ok") {
    failing = false;
    sendJson(response, 200, { failing });
    return;
  }

  if (failing) {
    sendJson(response, 500, { detail: "Mock API failure" });
    return;
  }

  if (url.pathname === "/api/public/services") {
    sendJson(response, 200, services);
    return;
  }

  const contentPrefix = "/api/public/content/";
  if (url.pathname.startsWith(contentPrefix)) {
    const key = decodeURIComponent(url.pathname.slice(contentPrefix.length));
    if (key in content) {
      sendJson(response, 200, {
        key,
        value: content[key],
        updated_at: "2026-12-14T10:00:00+03:00",
      });
      return;
    }
    sendJson(response, 404, { detail: "Content not found" });
    return;
  }

  sendJson(response, 404, { detail: "Not found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mock-public-api] listening on http://127.0.0.1:${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
