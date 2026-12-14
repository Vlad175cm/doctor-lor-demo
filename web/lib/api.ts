import type { LegalPage } from "@/lib/content";
import type { Service } from "@/lib/types";

/**
 * Server-side API access. Pages currently render static content from
 * `lib/content.ts`, so the build does not depend on the FastAPI service.
 * When the API is available, these helpers can replace the static fallbacks.
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T | null> {
  // Read the environment per call: tests stub it and serverless runtimes may
  // initialize it after this module is imported.
  const baseUrl = process.env.API_BASE_URL;
  const internalToken = process.env.API_INTERNAL_TOKEN;

  if (!baseUrl || !internalToken) {
    return null;
  }

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        "X-Internal-Token": internalToken,
        ...init?.headers,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export function getDoctor() {
  return apiFetch<Record<string, unknown>>("/public/doctor");
}

export function getServices() {
  return apiFetch<Service[]>("/public/services");
}

export function getContent(key: string) {
  return apiFetch<{ key: string; value: unknown }>(`/public/content/${encodeURIComponent(key)}`);
}

export function getLegalPages() {
  return apiFetch<LegalPage[]>("/public/legal-pages");
}
