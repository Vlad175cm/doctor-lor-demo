import { apiFetch } from "@/lib/api";
import { clinic, popularServices, services as staticServices } from "@/lib/content";
import type { ServiceCategory } from "@/lib/format";
import type { PublicService, Service } from "@/lib/types";

/**
 * Server-side data for public pages. Content and prices live in the API and
 * are edited from the admin panel; every helper falls back to the static
 * catalogue when the API is not configured or is unavailable.
 */

export const FALLBACK_HOURS =
  "Пн–Пт 10:00–19:00, Сб 10:00–16:00, Вс — выходной";

const DEFAULT_HERO = {
  title: "ЛОР-кабинет в Переславле-Залесском",
  subtitle:
    "Внимательный приём взрослых и детей. Консультации, диагностика и амбулаторные процедуры — без спешки и лишних назначений.",
  primaryCta: "Записаться",
  secondaryCta: "Позвонить",
} as const;

const DEFAULT_ABOUT = {
  title: "Спокойный приём и понятный план лечения",
  text:
    "Кабинет небольшой: вы общаетесь с врачом напрямую, без конвейера и длинных ожиданий. Если нужны дополнительные обследования, Василий Михайлович объяснит, зачем они нужны и куда обратиться.",
} as const;

const CATEGORY_SLUGS: readonly ServiceCategory[] = [
  "consultations",
  "diagnostics",
  "procedures",
];

const staticBySlug = new Map(staticServices.map((service) => [service.slug, service]));
const staticByName = new Map(staticServices.map((service) => [service.name, service]));

export type PublicHero = {
  title: string;
  subtitle: string;
  primaryCta: string;
  secondaryCta: string;
};

export type PublicAbout = {
  title: string;
  text: string;
};

export type PublicContactPhone = {
  label: string;
  href: string;
};

export type PublicContacts = {
  address: string;
  phones: PublicContactPhone[];
  email: string;
  hours: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPublicService(value: unknown): value is PublicService {
  if (!isRecord(value) || !isRecord(value.category)) {
    return false;
  }

  return (
    typeof value.slug === "string" &&
    value.slug.length > 0 &&
    typeof value.code === "string" &&
    typeof value.name === "string" &&
    typeof value.price === "number" &&
    Number.isFinite(value.price) &&
    typeof value.duration_min === "number" &&
    Number.isFinite(value.duration_min) &&
    typeof value.is_bookable_online === "boolean" &&
    typeof value.category.slug === "string"
  );
}

function toServiceCategory(slug: string): ServiceCategory | null {
  return CATEGORY_SLUGS.includes(slug as ServiceCategory)
    ? (slug as ServiceCategory)
    : null;
}

/** Maps the API row to the shape used by the public catalogue components. */
export function mapPublicService(item: PublicService): Service | null {
  const category = toServiceCategory(item.category.slug);
  if (!category) {
    return null;
  }

  return {
    slug: item.slug,
    code: item.code,
    name: item.name,
    category,
    summary:
      staticBySlug.get(item.slug)?.summary ??
      staticByName.get(item.name)?.summary ??
      "",
    prices: [{ price: item.price }],
    durationMin: item.duration_min,
    bookableOnline: item.is_bookable_online,
  };
}

export async function getPublicServices(): Promise<Service[]> {
  const data = await apiFetch<unknown>("/public/services");
  if (!Array.isArray(data)) {
    return staticServices;
  }

  const mapped = data
    .filter(isPublicService)
    .map(mapPublicService)
    .filter((service): service is Service => service !== null);

  return mapped.length > 0 ? mapped : staticServices;
}

export async function getPublicContent(key: string): Promise<unknown | null> {
  const data = await apiFetch<unknown>(
    `/public/content/${encodeURIComponent(key)}`,
  );
  return isRecord(data) && "value" in data ? data.value : null;
}

export function contentString(value: unknown, key: string): string | null {
  if (!isRecord(value)) {
    return null;
  }

  const field = value[key];
  if (typeof field !== "string") {
    return null;
  }

  const trimmed = field.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function contentStrings(value: unknown, key: string): string[] | null {
  if (!isRecord(value) || !Array.isArray(value[key])) {
    return null;
  }

  const items = value[key]
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);

  return items.length > 0 ? items : null;
}

export function phoneHref(label: string): string {
  const digits = label.replace(/\D/g, "");
  if (!digits) {
    return "tel:";
  }
  if (digits.length === 11 && digits.startsWith("8")) {
    return `tel:+7${digits.slice(1)}`;
  }
  if (digits.length === 11 && digits.startsWith("7")) {
    return `tel:+${digits}`;
  }
  return `tel:${digits}`;
}

export function resolveHero(value: unknown): PublicHero {
  return {
    title: contentString(value, "title") ?? DEFAULT_HERO.title,
    subtitle: contentString(value, "subtitle") ?? DEFAULT_HERO.subtitle,
    primaryCta: contentString(value, "primary_cta") ?? DEFAULT_HERO.primaryCta,
    secondaryCta:
      contentString(value, "secondary_cta") ?? DEFAULT_HERO.secondaryCta,
  };
}

export function resolveAbout(value: unknown): PublicAbout {
  return {
    title: contentString(value, "title") ?? DEFAULT_ABOUT.title,
    text: contentString(value, "text") ?? DEFAULT_ABOUT.text,
  };
}

export function resolveContacts(value: unknown): PublicContacts {
  const phoneLabels = contentStrings(value, "phones");

  return {
    address: contentString(value, "address") ?? clinic.address,
    phones:
      phoneLabels !== null
        ? phoneLabels.map((label) => ({ label, href: phoneHref(label) }))
        : clinic.phones.map((phone) => ({ ...phone })),
    email: contentString(value, "email") ?? clinic.email,
    hours: contentString(value, "hours") ?? FALLBACK_HOURS,
  };
}

/** Keeps the home "popular services" selection stable across static/API data. */
export function pickPopularServices(all: Service[], limit = 6): Service[] {
  const bySlug = new Map(all.map((service) => [service.slug, service]));
  const picked: Service[] = [];
  const seen = new Set<string>();

  for (const service of popularServices) {
    const match = bySlug.get(service.slug);
    if (match && !seen.has(match.slug)) {
      picked.push(match);
      seen.add(match.slug);
    }
  }

  for (const service of all) {
    if (picked.length >= limit) {
      break;
    }
    if (!seen.has(service.slug)) {
      picked.push(service);
      seen.add(service.slug);
    }
  }

  return picked.slice(0, limit);
}
