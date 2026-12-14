import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { services as staticServices } from "@/lib/content";

const API_SERVICE = {
  id: 1,
  slug: "pervichnaya-konsultaciya-vzroslaya",
  code: "B01.028.001",
  name: "Первичная консультация врача-оториноларинголога (взрослая)",
  price: 4321,
  duration_min: 45,
  is_bookable_online: true,
  category: { slug: "consultations", name: "Консультации" },
  sort_order: 2,
};

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadHelpers() {
  return import("./public-data");
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("API_BASE_URL", "http://api.test/");
  vi.stubEnv("API_INTERNAL_TOKEN", "test-token");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("getPublicServices", () => {
  it("maps API rows to the public Service shape", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([API_SERVICE]));
    vi.stubGlobal("fetch", fetchMock);
    const { getPublicServices } = await loadHelpers();

    const result = await getPublicServices();
    const staticService = staticServices.find(
      (service) => service.slug === API_SERVICE.slug,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "http://api.test/public/services",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(result).toEqual([
      {
        slug: API_SERVICE.slug,
        code: API_SERVICE.code,
        name: API_SERVICE.name,
        category: "consultations",
        summary: staticService?.summary,
        prices: [{ price: 4321 }],
        durationMin: 45,
        bookableOnline: true,
      },
    ]);
  });

  it("falls back to static services when the API is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const { getPublicServices } = await loadHelpers();

    await expect(getPublicServices()).resolves.toEqual(staticServices);
  });

  it("falls back to static services on a non-ok or malformed response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ detail: "unavailable" }, 503)),
    );
    const helpers = await loadHelpers();

    await expect(helpers.getPublicServices()).resolves.toEqual(staticServices);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([{ slug: "broken" }])),
    );

    await expect(helpers.getPublicServices()).resolves.toEqual(staticServices);
  });
});

describe("getPublicContent", () => {
  it("returns the value for an existing key", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        key: "home.hero",
        value: { title: "Новый заголовок главной" },
        updated_at: "2026-12-14T10:00:00+03:00",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { getPublicContent } = await loadHelpers();

    await expect(getPublicContent("home.hero")).resolves.toEqual({
      title: "Новый заголовок главной",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://api.test/public/content/home.hero",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("returns null when the API is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ detail: "not found" }, 404)),
    );
    const { getPublicContent } = await loadHelpers();

    await expect(getPublicContent("home.hero")).resolves.toBeNull();
  });
});

describe("contact content", () => {
  it("uses edited contacts and derives tel links", async () => {
    const { resolveContacts } = await loadHelpers();

    const contacts = resolveContacts({
      address: "Новый адрес, д. 7",
      phones: ["8 (900) 000-00-00"],
      email: "new@example.ru",
      hours: "пн–пт 09:00–18:00",
    });

    expect(contacts).toEqual({
      address: "Новый адрес, д. 7",
      phones: [{ label: "8 (900) 000-00-00", href: "tel:+79000000000" }],
      email: "new@example.ru",
      hours: "пн–пт 09:00–18:00",
    });
  });

  it("keeps static contacts when the content object is empty", async () => {
    const { resolveContacts } = await loadHelpers();

    const contacts = resolveContacts(null);

    expect(contacts.address).toContain("Ростовская");
    expect(contacts.phones[0]).toEqual({
      label: "+7 (48535) 6-01-06",
      href: "tel:+74853560106",
    });
    expect(contacts.hours).toContain("10:00–19:00");
  });
});
