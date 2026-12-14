import { describe, expect, it } from "vitest";
import {
  clinic,
  doctor,
  legalPages,
  searchSite,
  services,
  sitePages,
} from "./content";

const DEMO_WORDING = [
  /демо/i,
  /не является публичной офертой/i,
  /требует проверки юристом/i,
  /черновик/i,
];

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

const publicCopy = collectStrings({ clinic, doctor, services, legalPages, sitePages });

describe("public content", () => {
  it("keeps the full price list: 32 rows and 24 unique codes", () => {
    expect(services).toHaveLength(32);
    expect(new Set(services.map((service) => service.slug)).size).toBe(32);
    expect(new Set(services.map((service) => service.code)).size).toBe(24);
  });

  it("books online only consultations and keeps prices positive", () => {
    const bookable = services.filter((service) => service.bookableOnline);

    expect(bookable.map((service) => service.slug).sort()).toEqual([
      "pervichnaya-konsultaciya-detskaya",
      "pervichnaya-konsultaciya-vzroslaya",
      "povtornaya-konsultaciya",
    ]);
    expect(bookable.every((service) => service.category === "consultations")).toBe(true);

    for (const service of services) {
      expect(service.prices.length, service.slug).toBeGreaterThan(0);
      for (const item of service.prices) {
        expect(item.price, service.slug).toBeGreaterThan(0);
      }
      expect(["consultations", "diagnostics", "procedures"]).toContain(service.category);
    }
  });

  it("publishes all required legal documents once", () => {
    const slugs = legalPages.map((page) => page.slug);

    expect(slugs.sort()).toEqual([
      "dogovor",
      "licenziya",
      "nadzor",
      "politika",
      "pravila",
      "soglasie",
      "standarty",
      "strahovye",
      "vakansii",
    ]);
    expect(new Set(sitePages.map((page) => page.href)).size).toBe(sitePages.length);
  });

  it("does not expose demo or legal-disclaimer wording on public pages", () => {
    for (const text of publicCopy) {
      for (const pattern of DEMO_WORDING) {
        expect(text, `public copy matches ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it("accepts children from one month and keeps the lunch break internal", () => {
    expect(clinic.description).not.toContain("с 1 месяца");
    expect(doctor.intro).not.toContain("с 1 месяца");

    const copy = publicCopy.join(" ");
    expect(copy).not.toMatch(/с 1 года/);
    expect(copy).not.toMatch(/13:00[–-]13:15/);
    expect(copy).not.toMatch(/обед/i);
  });

  it("does not publish ratings, reviews or the lunch break as data", () => {
    expect("rating" in clinic).toBe(false);
    expect("lunch" in clinic).toBe(false);
    expect("documentsNote" in doctor).toBe(false);
    expect(doctor.photo).toMatch(/\.webp$/);
  });

  it("searches services, pages and documents", () => {
    expect(searchSite("тимпанометрия").some((result) => result.title === "Тимпанометрия")).toBe(true);
    expect(searchSite("лицензия").some((result) => result.kind === "Документ")).toBe(true);
    expect(searchSite("   ")).toEqual([]);
    expect(searchSite("ёрш").length).toBe(searchSite("ерш").length);
  });
});
