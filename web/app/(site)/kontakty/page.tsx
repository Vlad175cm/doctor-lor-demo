import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Clock, Mail, MapPin, Phone } from "@/components/icons";
import { clinic, legalPages } from "@/lib/content";
import { getPublicContent, resolveContacts } from "@/lib/public-data";

// Contacts are edited in the admin panel.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Контакты",
  description:
    "Адрес, телефоны, email и режим работы ЛОР-кабинета «Доктор ЛОР» в Переславле-Залесском: ул. Ростовская, 6.",
};

export default async function ContactsPage() {
  const contacts = resolveContacts(await getPublicContent("contacts"));
  const hoursRows = contacts.hours.split(/,\s*/).map((line) => {
    const separator = line.indexOf(" ");
    return separator === -1
      ? { days: line, time: "" }
      : { days: line.slice(0, separator), time: line.slice(separator + 1) };
  });

  return (
    <>
      <section className="container-page pb-10 pt-10 md:pt-14">
        <p className="eyebrow">
          <span className="eyebrow-dot" />
          Переславль-Залесский
        </p>
        <h1 className="mt-5 text-4xl leading-[1.02] text-ink sm:text-5xl lg:text-6xl">Контакты</h1>
        <p className="lead mt-5 max-w-2xl">
          Кабинет находится в центре города. Приём — по записи; позвоните, чтобы выбрать удобное время
          и уточнить подготовку к процедуре.
        </p>
      </section>

      <section className="container-page pb-14">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="card p-5 sm:p-6">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <MapPin className="h-5 w-5" />
            </span>
            <h2 className="mt-4 text-base text-ink">Адрес</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{contacts.address}</p>
            <a
              href={clinic.yandexMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-accent-strong hover:underline"
            >
              Открыть на карте
              <ArrowRight className="h-4 w-4" />
            </a>
          </div>

          <div className="card p-5 sm:p-6">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <Phone className="h-5 w-5" />
            </span>
            <h2 className="mt-4 text-base text-ink">Телефоны</h2>
            <ul className="mt-2 grid gap-1.5 text-sm text-muted">
              {contacts.phones.map((phone) => (
                <li key={phone.href}>
                  <a href={phone.href} className="hover:text-brand">
                    {phone.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div className="card p-5 sm:p-6">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <Mail className="h-5 w-5" />
            </span>
            <h2 className="mt-4 text-base text-ink">Email</h2>
            <a href={`mailto:${contacts.email}`} className="mt-2 block break-all text-sm text-muted hover:text-brand">
              {contacts.email}
            </a>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Для вопросов по записи и документам. Не отправляйте медицинские данные без необходимости.
            </p>
          </div>

          <div className="card p-5 sm:p-6">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <Clock className="h-5 w-5" />
            </span>
            <h2 className="mt-4 text-base text-ink">Режим работы</h2>
            <ul className="mt-2 grid gap-1 text-sm text-muted">
              {hoursRows.map((row, index) => (
                <li key={`${row.days}-${index}`} className="flex justify-between gap-3">
                  <span>{row.days}</span>
                  <span className="text-ink">{row.time}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="container-page pb-16">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_.9fr]">
          <a
            href={clinic.yandexMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="map-placeholder group relative flex min-h-[360px] flex-col justify-end overflow-hidden rounded-[28px] border border-line p-4 shadow-xl sm:min-h-[460px]"
          >
            <span className="sr-only">Открыть адрес кабинета на Яндекс Картах. </span>
            <div className="glass relative rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand">Как добраться</p>
              <p className="mt-2 text-lg font-semibold text-ink">{clinic.addressShort}</p>
              <p className="mt-1 text-sm text-muted">{clinic.city}, Ярославская область</p>
              <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-accent-strong">
                Построить маршрут
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </span>
            </div>
          </a>

          <div className="card p-6 sm:p-8">
            <h2 className="text-xl text-ink">Реквизиты</h2>
            <dl className="mt-5 grid gap-3 text-sm">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">Наименование</dt>
                <dd className="mt-0.5 text-ink">{clinic.legalName}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">ИНН / КПП</dt>
                <dd className="mt-0.5 text-ink">
                  {clinic.requisites.inn} / {clinic.requisites.kpp}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">ОГРН</dt>
                <dd className="mt-0.5 text-ink">{clinic.requisites.ogrn}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">Лицензия</dt>
                <dd className="mt-0.5 text-ink">
                  {clinic.license.number} от {clinic.license.date}
                </dd>
              </div>
            </dl>
            <p className="mt-5 border-t border-line pt-4 text-xs leading-relaxed text-muted">
              Полные сведения, политика обработки данных и правила приёма — в разделе{" "}
              <Link href="/informaciya" className="text-brand underline underline-offset-2 hover:text-brand-strong">
                «Информация»
              </Link>
              .
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {["politika", "licenziya", "pravila"].map((slug) => {
                const page = legalPages.find((item) => item.slug === slug);
                return page ? (
                  <Link key={slug} href={`/informaciya/${slug}`} className="chip hover:text-brand">
                    {page.title}
                  </Link>
                ) : null;
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="container-page pb-20">
        <div className="panel-brand flex flex-col gap-5 rounded-[28px] p-7 sm:flex-row sm:items-center sm:justify-between sm:p-9">
          <div>
            <h2 className="text-2xl text-white">Записаться на приём</h2>
            <p className="mt-2 text-sm leading-relaxed text-white">
              Онлайн — на консультации. Процедуры — после консультации или по телефону.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/zapis" className="btn bg-white text-[#00595f] hover:bg-white/90">
              Записаться
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a href={contacts.phones[0].href} className="btn border-white/40 bg-white/10 text-white hover:bg-white/20">
              <Phone className="h-4 w-4" />
              Позвонить
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
