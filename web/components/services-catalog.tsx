"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Phone, Search } from "@/components/icons";
import { categoryLabels, formatPrice, positionsLabel, type ServiceCategory } from "@/lib/format";
import type { Service } from "@/lib/types";

type Filter = "all" | ServiceCategory;

const filterLabels: { value: Filter; label: string }[] = [
  { value: "all", label: "Все услуги" },
  { value: "consultations", label: "Консультации" },
  { value: "diagnostics", label: "Диагностика" },
  { value: "procedures", label: "Процедуры" },
];

function normalize(value: string): string {
  return value.toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
}

export function ServicesCatalog({
  services,
  phoneHref,
  phoneLabel,
}: {
  services: Service[];
  phoneHref: string;
  phoneLabel: string;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const counts = {
    all: services.length,
    consultations: services.filter((service) => service.category === "consultations").length,
    diagnostics: services.filter((service) => service.category === "diagnostics").length,
    procedures: services.filter((service) => service.category === "procedures").length,
  } satisfies Record<Filter, number>;

  const minPrice =
    services.length > 0
      ? Math.min(...services.flatMap((service) => service.prices.map((item) => item.price)))
      : 0;
  const positions = positionsLabel(services.length);

  const needle = normalize(query);
  const visible = services.filter((service) => {
    if (filter !== "all" && service.category !== filter) {
      return false;
    }
    if (!needle) {
      return true;
    }
    const haystack = normalize(
      `${service.name} ${service.summary} ${service.code} ${service.prices
        .map((item) => item.label ?? "")
        .join(" ")}`,
    );
    return haystack.includes(needle);
  });

  return (
    <div>
      <section className="panel-brand relative overflow-hidden rounded-[32px] shadow-2xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-white/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-36 left-1/3 h-96 w-96 rounded-full bg-accent/20 blur-3xl"
        />

        <div className="relative px-5 py-9 sm:px-8 sm:py-11 lg:px-12 lg:py-14">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/85">
              Прайс от 14.09.2026
            </p>
            <h1 className="mt-4 text-4xl leading-[1.02] text-white sm:text-5xl lg:text-6xl">
              Услуги и цены
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-white/90 sm:text-base">
              {positions}: консультации, диагностика и амбулаторные процедуры. Онлайн-запись — на
              первичную и повторную консультацию ЛОР-врача; сурдолог и процедуры — по телефону.
            </p>
            <div className="mt-6 flex flex-wrap gap-2 text-xs font-medium text-white">
              <span className="rounded-full border border-white/25 bg-white/10 px-3 py-1.5">{positions}</span>
              <span className="rounded-full border border-white/25 bg-white/10 px-3 py-1.5">
                Цены от {formatPrice(minPrice)}
              </span>
              <span className="rounded-full border border-white/25 bg-white/10 px-3 py-1.5">
                Онлайн-запись на консультации
              </span>
            </div>
          </div>

          <div className="glass mt-8 rounded-[26px] p-4 sm:p-5">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
              <div className="relative w-full xl:max-w-md">
                <label htmlFor="service-search" className="sr-only">
                  Найти услугу
                </label>
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input
                  id="service-search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Найти услугу или процедуру"
                  autoComplete="off"
                  className="h-12 w-full rounded-full border border-line bg-white pl-11 pr-4 text-sm text-ink outline-none transition focus:border-brand"
                />
              </div>

              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Фильтр по категориям">
                {filterLabels.map((item) => {
                  const active = filter === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(item.value)}
                      className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                        active
                          ? "border-brand bg-brand text-white"
                          : "border-line bg-white text-muted hover:border-brand/40 hover:text-brand"
                      }`}
                    >
                      {item.label}
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none ${
                          active ? "bg-white/20 text-white" : "bg-bg text-muted"
                        }`}
                      >
                        {counts[item.value]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4 text-sm sm:flex-row sm:items-center sm:justify-between">
              <p className="text-muted" role="status" aria-live="polite">
                Показано <span className="font-semibold text-ink">{visible.length}</span> из{" "}
                {services.length}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {query ? (
                  <button
                    type="button"
                    className="font-medium text-brand hover:underline"
                    onClick={() => setQuery("")}
                  >
                    Сбросить поиск
                  </button>
                ) : null}
                <a
                  href={phoneHref}
                  className="inline-flex items-center gap-1.5 font-semibold text-brand hover:underline"
                >
                  <Phone className="h-4 w-4" />
                  {phoneLabel}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <h2 className="sr-only">Каталог услуг</h2>

      {visible.length === 0 ? (
        <div className="card mt-6 p-8 text-center">
          <p className="text-lg font-semibold text-ink">Ничего не нашлось</p>
          <p className="mt-2 text-sm text-muted">
            Попробуйте другое слово или позвоните — администратор подскажет нужную услугу.
          </p>
          <a href={phoneHref} className="btn btn-brand btn-sm mt-5">
            <Phone className="h-4 w-4" />
            {phoneLabel}
          </a>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((service) => (
            <article
              key={service.slug}
              id={service.slug}
              data-service={service.slug}
              data-slug={service.slug}
              data-bookable={service.bookableOnline ? "true" : "false"}
              className="card card-lift flex scroll-mt-28 flex-col p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip">{categoryLabels[service.category]}</span>
                {service.bookableOnline ? (
                  <span className="chip border-brand/25 bg-[#e7f1f2] text-brand">Онлайн-запись</span>
                ) : null}
              </div>

              <h3 className="mt-3 text-lg leading-snug text-ink">{service.name}</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{service.summary}</p>

              <dl className="mt-4 grid gap-1.5 border-t border-line pt-4">
                {service.prices.map((item, index) => (
                  <div
                    key={`${service.slug}-${index}`}
                    className={
                      service.prices.length === 1
                        ? "flex items-baseline justify-between gap-3"
                        : "flex items-baseline justify-between gap-3 text-sm"
                    }
                  >
                    <dt className={service.prices.length === 1 ? "text-sm text-muted" : "text-muted"}>
                      {item.label ?? "Стоимость"}
                    </dt>
                    <dd
                      className={
                        service.prices.length === 1
                          ? "text-xl font-semibold tracking-tight text-ink"
                          : "font-semibold text-ink"
                      }
                    >
                      {formatPrice(item.price)}
                    </dd>
                  </div>
                ))}
              </dl>

              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="text-[11px] text-muted">
                  Код: {service.code}
                  {service.durationMin ? ` · ${service.durationMin} мин` : ""}
                </span>
                {service.bookableOnline ? (
                  <Link
                    href="/zapis"
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-strong hover:underline"
                  >
                    Записаться
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <a
                    href={phoneHref}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline"
                  >
                    <Phone className="h-4 w-4" />
                    Уточнить
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
