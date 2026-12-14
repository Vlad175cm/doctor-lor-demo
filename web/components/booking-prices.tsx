"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight } from "@/components/icons";
import { formatPrice } from "@/lib/format";
import type { PublicService, Service } from "@/lib/types";

type PriceRow = {
  id: string;
  name: string;
  price: number;
  durationMin: number | null;
};

function fromStatic(service: Service): PriceRow | null {
  const price = service.prices[0]?.price;
  if (price === undefined) {
    return null;
  }
  return {
    id: service.slug,
    name: service.name,
    price,
    durationMin: service.durationMin ?? null,
  };
}

function fromApi(service: PublicService): PriceRow {
  return {
    id: service.slug,
    name: service.name,
    price: service.price,
    durationMin: service.duration_min,
  };
}

function isPublicService(value: unknown): value is PublicService {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.slug === "string" &&
    typeof record.name === "string" &&
    typeof record.price === "number" &&
    typeof record.duration_min === "number" &&
    typeof record.is_bookable_online === "boolean" &&
    typeof record.category === "object" &&
    record.category !== null &&
    typeof (record.category as { slug?: unknown }).slug === "string"
  );
}

/**
 * Sidebar prices come from the API when it is reachable and fall back to the
 * static catalogue. Durations are data fields (`duration_min` / `durationMin`),
 * not inferred from the service slug.
 */
export function BookingPrices({ fallback }: { fallback: Service[] }) {
  const [apiServices, setApiServices] = useState<PublicService[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/public/services", {
      signal: controller.signal,
      cache: "no-store",
      redirect: "manual",
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`services: ${response.status}`);
        }
        return response.json() as Promise<unknown>;
      })
      .then((data) => {
        if (!Array.isArray(data)) {
          throw new Error("services: invalid payload");
        }
        const consultations = data
          .filter(isPublicService)
          .filter(
            (service) =>
              service.category.slug === "consultations" && service.is_bookable_online,
          )
          .sort((left, right) => left.sort_order - right.sort_order);
        if (consultations.length > 0) {
          setApiServices(consultations);
        }
      })
      .catch(() => {
        // Static fallback stays visible; a gate redirect also lands here.
      });

    return () => controller.abort();
  }, []);

  const rows = apiServices
    ? apiServices.map(fromApi)
    : fallback.map(fromStatic).filter((row): row is PriceRow => row !== null);

  return (
    <div className="card p-6 sm:p-7" data-testid="booking-prices" data-source={apiServices ? "api" : "static"}>
      <h2 className="text-xl text-ink">Консультации и цены</h2>
      <ul className="mt-4 divide-y divide-line">
        {rows.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-4 py-3.5">
            <div>
              <p className="text-sm font-medium leading-snug text-ink">{row.name}</p>
              {row.durationMin !== null ? (
                <p className="mt-1 text-xs text-muted">{row.durationMin} минут</p>
              ) : null}
            </div>
            <p className="shrink-0 text-sm font-semibold text-ink">{formatPrice(row.price)}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-muted">Консультация сурдолога — по телефону.</p>
      <Link href="/uslugi" className="btn btn-ghost btn-sm mt-5 w-full">
        Все услуги и цены
        <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
}
