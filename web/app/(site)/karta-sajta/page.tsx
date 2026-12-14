import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "@/components/icons";
import { categoryLabels } from "@/lib/format";
import { legalPages, services, sitePages } from "@/lib/content";

export const metadata: Metadata = {
  title: "Карта сайта",
  description: "Все страницы сайта кабинета «Доктор ЛОР»: услуги, врач, информация и контакты.",
};

const serviceGroups = (["consultations", "diagnostics", "procedures"] as const).map((category) => ({
  category,
  label: categoryLabels[category],
  items: services.filter((service) => service.category === category),
}));

export default function SitemapPage() {
  return (
    <>
      <section className="container-page pb-10 pt-10 md:pt-14">
        <p className="eyebrow">
          <span className="eyebrow-dot" />
          Навигация
        </p>
        <h1 className="mt-5 text-4xl leading-[1.02] text-ink sm:text-5xl lg:text-6xl">Карта сайта</h1>
        <p className="lead mt-5 max-w-2xl">
          Все разделы в одном месте. Сайт закрыт от индексации поисковыми системами.
        </p>
      </section>

      <section className="container-page pb-16">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card p-6 sm:p-8">
            <h2 className="text-xl text-ink">Основные страницы</h2>
            <ul className="mt-4 grid gap-2">
              {sitePages.map((page) => (
                <li key={page.href}>
                  <Link
                    href={page.href}
                    className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3 text-sm font-medium text-ink transition hover:border-brand/30 hover:text-brand"
                  >
                    {page.title}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="card p-6 sm:p-8">
            <h2 className="text-xl text-ink">Информация и документы</h2>
            <ul className="mt-4 grid gap-2">
              {legalPages.map((page) => (
                <li key={page.slug}>
                  <Link
                    href={`/informaciya/${page.slug}`}
                    className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3 text-sm font-medium text-ink transition hover:border-brand/30 hover:text-brand"
                  >
                    {page.title}
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="container-page pb-20">
        <h2 className="text-2xl text-ink">Услуги и цены</h2>
        <p className="mt-2 text-sm text-muted">
          32 позиции в прайсе. Ссылки ведут к карточкам услуг.
        </p>
        <div className="mt-6 grid gap-6 lg:grid-cols-3">
          {serviceGroups.map((group) => (
            <div key={group.category} className="card p-5">
              <h3 className="text-base font-semibold text-ink">{group.label}</h3>
              <ul className="mt-3 grid gap-1.5">
                {group.items.map((service) => (
                  <li key={service.slug}>
                    <Link
                      href={`/uslugi#${service.slug}`}
                      className="block text-sm leading-snug text-muted transition hover:text-brand"
                    >
                      {service.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
