import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "@/components/icons";
import { clinic, getLegalPage, legalPages } from "@/lib/content";

export const dynamicParams = false;

type PageParams = { slug: string };

export function generateStaticParams() {
  return legalPages.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<PageParams>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = getLegalPage(slug);

  if (!page) {
    return { title: "Документ не найден" };
  }

  return {
    title: page.title,
    description: page.short,
  };
}

export default async function LegalDocumentPage({ params }: { params: Promise<PageParams> }) {
  const { slug } = await params;
  const page = getLegalPage(slug);

  if (!page) {
    notFound();
  }

  return (
    <>
      <section className="container-page pb-8 pt-10 md:pt-14">
        <nav aria-label="Хлебные крошки" className="text-xs text-muted">
          <Link href="/" className="hover:text-brand">
            Главная
          </Link>
          <span className="mx-2" aria-hidden="true">
            /
          </span>
          <Link href="/informaciya" className="hover:text-brand">
            Информация
          </Link>
          <span className="mx-2" aria-hidden="true">
            /
          </span>
          <span className="text-ink">{page.title}</span>
        </nav>

        <div className="mt-6 max-w-3xl">
          <p className="eyebrow">
            <span className="eyebrow-dot" />
            Документ
          </p>
          <h1 className="mt-5 text-4xl leading-[1.05] text-ink sm:text-5xl">{page.title}</h1>
          <p className="mt-3 text-sm text-muted">Обновлено: {page.updated}</p>
          <p className="lead mt-5">{page.lead}</p>
        </div>
      </section>

      <section className="container-page pb-16 lg:pb-20">
        <div className="grid gap-8 lg:grid-cols-[300px_1fr] lg:gap-12">
          <aside className="lg:sticky lg:top-24 lg:self-start">
            <div className="card p-4">
              <p className="px-2 text-xs font-semibold uppercase tracking-wide text-muted">Документы</p>
              <nav className="mt-2 grid gap-1" aria-label="Документы раздела «Информация»">
                {legalPages.map((item) => (
                  <Link
                    key={item.slug}
                    href={`/informaciya/${item.slug}`}
                    aria-current={item.slug === page.slug ? "page" : undefined}
                    className={`rounded-xl px-2.5 py-2 text-sm leading-snug transition ${
                      item.slug === page.slug
                        ? "bg-brand/10 font-semibold text-brand"
                        : "text-muted hover:bg-bg hover:text-brand"
                    }`}
                  >
                    {item.title}
                  </Link>
                ))}
              </nav>
            </div>
            <Link href="/informaciya" className="mt-3 inline-flex items-center gap-1.5 px-2 text-sm font-medium text-accent-strong hover:underline">
              Все документы и сведения
              <ArrowRight className="h-4 w-4" />
            </Link>
          </aside>

          <article className="card legal-prose p-6 sm:p-8 lg:p-10">
            {page.sections.map((section) => (
              <section key={section.heading}>
                <h2>{section.heading}</h2>
                {section.paragraphs?.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                {section.bullets ? (
                  <ul>
                    {section.bullets.map((bullet) => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}

            <p className="mt-10 border-t border-line pt-5 text-sm leading-relaxed text-muted">
              Вопросы по документу:{" "}
              <a href={`mailto:${clinic.email}`} className="text-brand underline underline-offset-2 hover:text-brand-strong">
                {clinic.email}
              </a>
              ,{" "}
              <a href={clinic.phones[0].href} className="text-brand underline underline-offset-2 hover:text-brand-strong">
                {clinic.phones[0].label}
              </a>
              .
            </p>
          </article>
        </div>
      </section>
    </>
  );
}
