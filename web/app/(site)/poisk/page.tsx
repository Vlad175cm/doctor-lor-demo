import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Search } from "@/components/icons";
import { clinic, searchSite, sitePages } from "@/lib/content";

export const metadata: Metadata = {
  title: "Поиск",
  description: "Поиск по услугам и страницам сайта кабинета «Доктор ЛОР».",
};

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const raw = params.q;
  const query = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  const results = searchSite(query);

  return (
    <>
      <section className="container-page pb-8 pt-10 md:pt-14">
        <p className="eyebrow">
          <span className="eyebrow-dot" />
          По сайту
        </p>
        <h1 className="mt-5 text-4xl leading-[1.02] text-ink sm:text-5xl lg:text-6xl">Поиск</h1>
        <p className="lead mt-5 max-w-2xl">
          Найдите услугу, цену или документ. Поиск работает по услугам и страницам сайта.
        </p>

        <form action="/poisk" method="get" className="mt-7 flex max-w-2xl flex-col gap-2 sm:flex-row" role="search">
          <label htmlFor="site-search" className="sr-only">
            Поисковый запрос
          </label>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              id="site-search"
              type="search"
              name="q"
              defaultValue={query}
              placeholder="Например: тимпанометрия, лицензия, запись"
              autoComplete="off"
              className="h-12 w-full rounded-full border border-line bg-card pl-11 pr-4 text-sm text-ink outline-none transition focus:border-brand"
            />
          </div>
          <button type="submit" className="btn btn-primary shrink-0">
            Найти
          </button>
        </form>
      </section>

      <section className="container-page pb-20">
        {query ? (
          <div>
            <p className="text-sm text-muted" role="status" aria-live="polite">
              {results.length > 0 ? `Найдено: ${results.length}` : "Ничего не найдено"} по запросу «{query}»
            </p>

            {results.length > 0 ? (
              <ul className="mt-5 grid gap-3">
                {results.map((result) => (
                  <li key={`${result.kind}-${result.href}-${result.title}`}>
                    <Link
                      href={result.href}
                      className="card card-lift group flex items-start justify-between gap-5 p-5"
                    >
                      <div>
                        <span className="chip">{result.kind}</span>
                        <h2 className="mt-2.5 text-lg leading-snug text-ink group-hover:text-brand">
                          {result.title}
                        </h2>
                        <p className="mt-1.5 text-sm leading-relaxed text-muted">{result.description}</p>
                      </div>
                      <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-1 group-hover:text-brand" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="card mt-5 p-8">
                <p className="text-lg font-semibold text-ink">По запросу ничего не нашлось</p>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Попробуйте другое слово — например, «консультация», «слух» или «лицензия». Или
                  позвоните администратору.
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <a href={clinic.phones[0].href} className="btn btn-brand btn-sm">
                    {clinic.phones[0].label}
                  </a>
                  <Link href="/uslugi" className="btn btn-ghost btn-sm">
                    Все услуги
                  </Link>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="card p-6 sm:p-8">
              <h2 className="text-xl text-ink">Часто ищут</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {["консультация", "тимпанометрия", "серная пробка", "лицензия", "запись", "политика"].map(
                  (term) => (
                    <Link key={term} href={`/poisk?q=${encodeURIComponent(term)}`} className="chip hover:text-brand">
                      {term}
                    </Link>
                  ),
                )}
              </div>
            </div>
            <div className="card p-6 sm:p-8">
              <h2 className="text-xl text-ink">Разделы сайта</h2>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {sitePages.slice(0, 6).map((page) => (
                  <li key={page.href}>
                    <Link href={page.href} className="text-sm text-muted hover:text-brand">
                      {page.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
