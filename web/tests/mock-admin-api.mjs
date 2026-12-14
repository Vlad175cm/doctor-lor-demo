import { createServer } from "node:http";

/**
 * Minimal FastAPI stand-in for Playwright. The Next server calls
 * `/admin/me` for the server-side session guard; everything else is mocked
 * in the browser by page.route(). `/public/*` intentionally fails closed to
 * preserve the "API unavailable" path exercised by the gate tests.
 */

const PORT = Number(process.env.MOCK_API_PORT ?? 3201);
const ADMIN_ROLES = new Set(["owner", "admin"]);

function sendJson(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  response.end(text);
}

function bearerToken(request) {
  const header = request.headers.authorization ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  return match ? match[1] : "";
}

function decodeClaims(token) {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[2]) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (
      payload === null ||
      typeof payload !== "object" ||
      !Number.isSafeInteger(Number(payload.sub)) ||
      Number(payload.sub) <= 0 ||
      !Number.isFinite(Number(payload.exp)) ||
      Number(payload.exp) * 1000 <= Date.now() ||
      !ADMIN_ROLES.has(payload.role)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function currentAdmin(request) {
  const token = bearerToken(request);
  if (!token || token.endsWith(".revoked-signature")) {
    return null;
  }
  return decodeClaims(token);
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const method = request.method ?? "GET";

  if (url.pathname === "/health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname.startsWith("/public/")) {
    sendJson(response, 503, { error: "Онлайн-запись временно недоступна" });
    return;
  }

  if (!url.pathname.startsWith("/admin/")) {
    sendJson(response, 404, { detail: "Not found" });
    return;
  }

  if (url.pathname === "/admin/me") {
    const admin = currentAdmin(request);
    if (!admin) {
      sendJson(response, 401, { detail: "Invalid or revoked token" });
      return;
    }
    sendJson(response, 200, {
      id: Number(admin.sub),
      username: "lyzlov",
      role: admin.role,
      is_active: true,
    });
    return;
  }

  const admin = currentAdmin(request);
  if (!admin) {
    sendJson(response, 401, { detail: "Invalid or revoked token" });
    return;
  }

  if (method === "GET" || method === "HEAD") {
    if (url.pathname === "/admin/dashboard") {
      sendJson(response, 200, {
        today: 0,
        week: 0,
        upcoming: 0,
        cancelled: 0,
        by_status: { confirmed: 0, cancelled: 0, completed: 0, no_show: 0 },
      });
      return;
    }
    if (url.pathname.startsWith("/admin/content/")) {
      const key = decodeURIComponent(url.pathname.slice("/admin/content/".length));
      sendJson(response, 404, { detail: "Content not found", key });
      return;
    }
    const collection =
      url.pathname === "/admin/services" ||
      url.pathname === "/admin/appointments" ||
      url.pathname === "/admin/schedule/template" ||
      url.pathname === "/admin/schedule/exceptions" ||
      url.pathname === "/admin/notifications" ||
      url.pathname === "/admin/audit" ||
      url.pathname === "/admin/users";
    if (collection) {
      sendJson(response, 200, []);
      return;
    }
    sendJson(response, 404, { detail: "Not found" });
    return;
  }

  // Mutations are normally intercepted by page.route(); this keeps unmocked
  // requests from turning into confusing 503s.
  if (method === "DELETE") {
    response.writeHead(204, { "cache-control": "no-store" });
    response.end();
    return;
  }

  sendJson(response, 200, {});
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-admin-api] listening on http://127.0.0.1:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
