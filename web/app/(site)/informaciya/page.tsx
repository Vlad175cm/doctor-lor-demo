import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "@/components/icons";
import { clinic, legalPages } from "@/lib/content";

export const metadata: Metadata = {
  title: "Информация",
  description:
    "Обязательная информация кабинета «Доктор ЛОР»: лицензия, политика обработки данных, согласие, договор, правила приёма, надзор и стандарты помощи.",
};

export default function InformationPage() {
  return (
    <>
      <section className="container-page pb-10 pt-10 md:pt-14">
        <p className="eyebrow">
          <span className="eyebrow-dot" />
          Документы и сведения
        </p>
        <h1 className="mt-5 text-4xl leading-[1.02] text-ink sm:text-5xl lg:text-6xl">Информация</h1>
        <p className="lead mt-5 max-w-3xl">
          Обязательные сведения о медицинской организации, документах и правах пациентов.
        </p>
      </section>

      <section className="container-page pb-14">
        <div className="grid gap-4 lg:grid-cols-[1.35fr_.65fr]">
          <div className="grid gap-4 sm:grid-cols-2">
            {legalPages.map((page, index) => (
              <Link
                key={page.slug}
                href={`/informaciya/${page.slug}`}
                className="card card-lift group flex flex-col p-5 sm:p-6"
              >
                <div className="flex items-start justify-between gap-4">
                  <span className="text-xs font-semibold text-brand">{String(index + 1).padStart(2, "0")}</span>
                  <ArrowRight className="h-4 w-4 text-muted transition-transform group-hover:translate-x-1 group-hover:text-brand" />
                </div>
                <h2 className="mt-3 text-lg leading-snug text-ink group-hover:text-brand">{page.title}</h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{page.short}</p>
              </Link>
            ))}
          </div>

          <div className="grid content-start gap-4">
            <div className="card p-6">
              <h2 className="text-lg text-ink">Лицензия</h2>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-brand">{clinic.license.number}</p>
              <p className="mt-1 text-sm text-muted">от {clinic.license.date}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted">{clinic.license.issuer}.</p>
              <Link href="/informaciya/licenziya" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-accent-strong hover:underline">
                Подробнее о лицензии
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="card p-6">
              <h2 className="text-lg text-ink">Реквизиты</h2>
              <dl className="mt-3 grid gap-2 text-sm text-muted">
                <div>
                  <dt className="text-xs uppercase tracking-wide">Организация</dt>
                  <dd className="text-ink">{clinic.legalName}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide">ИНН / КПП</dt>
                  <dd className="text-ink">
                    {clinic.requisites.inn} / {clinic.requisites.kpp}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide">ОГРН</dt>
                  <dd className="text-ink">{clinic.requisites.ogrn}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide">Адрес</dt>
                  <dd className="text-ink">{clinic.address}</dd>
                </div>
              </dl>
            </div>

          </div>
        </div>
      </section>

      <section className="container-page pb-20">
        <div className="rounded-[28px] border border-line bg-card/60 p-6 text-sm leading-relaxed text-muted sm:p-8">
          <p>
            <strong className="font-semibold text-ink">Имеются противопоказания.</strong> Необходима
            консультация специалиста. Информация на сайте носит справочный характер и не заменяет
            приём врача.
          </p>
          <p className="mt-3">
            Контакты для вопросов:{" "}
            <a href={clinic.phones[0].href} className="text-brand underline underline-offset-2 hover:text-brand-strong">
              {clinic.phones[0].label}
            </a>
            ,{" "}
            <a href={`mailto:${clinic.email}`} className="break-all text-brand underline underline-offset-2 hover:text-brand-strong">
              {clinic.email}
            </a>
            .
          </p>
        </div>
      </section>
    </>
  );
}
