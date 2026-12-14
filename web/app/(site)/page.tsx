import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Fragment } from "react";
import { SectionHeading } from "@/components/section-heading";
import { ArrowRight, Check, Clock, Mail, MapPin, Phone } from "@/components/icons";
import { categoryLabels, formatPrice, positionsLabel } from "@/lib/format";
import { clinic, doctor } from "@/lib/content";
import {
  getPublicContent,
  getPublicServices,
  pickPopularServices,
  resolveAbout,
  resolveContacts,
  resolveHero,
} from "@/lib/public-data";

// Prices and content are edited in the admin panel, so the page must render
// per request instead of being frozen at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "ЛОР-кабинет в Переславле-Залесском",
  description:
    "«Доктор ЛОР» — амбулаторный ЛОР-кабинет в Переславле-Залесском. Взрослые и дети, консультации, диагностика, процедуры. Онлайн-запись.",
};

const trustItems = [
  `Лицензия ${clinic.license.number}`,
  "Взрослые и дети",
  "Онлайн-запись на первичную и повторную консультацию",
];

const brandTail = "в Переславле-Залесском";

export default async function HomePage() {
  const [heroValue, aboutValue, contactsValue, allServices] = await Promise.all([
    getPublicContent("home.hero"),
    getPublicContent("home.about"),
    getPublicContent("contacts"),
    getPublicServices(),
  ]);

  const hero = resolveHero(heroValue);
  const about = resolveAbout(aboutValue);
  const contacts = resolveContacts(contactsValue);
  const popularServices = pickPopularServices(allServices);
  const positions = positionsLabel(allServices.length);
  const hoursLines = contacts.hours.split(/,\s*/);
  const titleHasBrandTail = hero.title.endsWith(brandTail);
  const titlePrefix = titleHasBrandTail
    ? hero.title.slice(0, -brandTail.length)
    : hero.title;

  const advantages = [
    {
      value: "2003",
      title: "Стаж 24 года",
      text: "Василий Михайлович работает врачом с 2003 года: ЯГМА 1997–2003, ординатура, Переславская ЦРБ.",
    },
    {
      value: "2011",
      title: "Свой кабинет",
      text: "С 2011 года — собственный кабинет «Доктор ЛОР» в центре Переславля-Залесского.",
    },
    {
      value: String(allServices.length),
      title: "Позиции в прайсе",
      text: "Консультации, диагностика и амбулаторные процедуры — весь прайс на сайте.",
    },
  ];

  return (
    <>
      <section className="relative overflow-hidden">
        <div className="container-page relative grid gap-10 pb-14 pt-10 md:pt-14 lg:grid-cols-[1.12fr_.88fr] lg:items-center lg:gap-14 lg:pb-20">
          <div>
            <span className="eyebrow">
              <span className="eyebrow-dot" />
              Переславль-Залесский · с 2011 года
            </span>
            <h1 className="mt-5 max-w-4xl text-[clamp(2.7rem,6vw,4.8rem)] leading-[0.98] tracking-[-0.05em] text-ink">
              {titleHasBrandTail ? (
                <>
                  {titlePrefix}
                  <span className="text-brand">{brandTail}</span>
                </>
              ) : (
                hero.title
              )}
            </h1>
            <p className="lead mt-6 max-w-xl">{hero.subtitle}</p>

            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/zapis" className="btn btn-primary">
                {hero.primaryCta}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a href={contacts.phones[0].href} className="btn btn-ghost">
                <Phone className="h-4 w-4 text-brand" />
                {contacts.phones[0].label}
              </a>
            </div>

            <dl className="mt-10 grid max-w-xl grid-cols-3 gap-3 border-t border-line pt-6">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">Стаж</dt>
                <dd className="mt-1 text-lg font-semibold tracking-tight text-ink sm:text-2xl">24 года</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">Кабинет</dt>
                <dd className="mt-1 text-lg font-semibold tracking-tight text-ink sm:text-2xl">с 2011</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">Прайс</dt>
                <dd className="mt-1 text-lg font-semibold tracking-tight text-ink sm:text-2xl">{positions}</dd>
              </div>
            </dl>
          </div>

          <div className="relative mx-auto hidden w-full max-w-[430px] lg:block">
            <div
              aria-hidden="true"
              className="absolute -inset-4 rounded-[40px] bg-gradient-to-br from-brand/25 via-transparent to-accent/25 blur-2xl"
            />
            <div className="glass relative overflow-hidden rounded-[32px] p-7">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-brand/15 blur-2xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-accent/15 blur-2xl"
              />
              <div className="relative">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">Приём по записи</p>
                <p className="mt-3 text-2xl font-semibold leading-tight tracking-tight text-ink">
                  Взрослые и дети
                </p>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Консультации, диагностика и амбулаторные процедуры в центре города.
                </p>

                <div className="mt-7 grid gap-4 border-t border-line pt-6 text-sm">
                  <p className="flex items-start gap-2.5 text-ink">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                    <span>
                      {hoursLines.map((line, index) => (
                        <Fragment key={line}>
                          {index > 0 ? <br /> : null}
                          {line}
                        </Fragment>
                      ))}
                    </span>
                  </p>
                  <p className="flex items-start gap-2.5 text-ink">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                    {contacts.address}
                  </p>
                  <p className="flex items-start gap-2.5 text-ink">
                    <Phone className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                    <a href={contacts.phones[0].href} className="hover:text-brand">
                      {contacts.phones[0].label}
                    </a>
                  </p>
                </div>

                <div className="mt-7 flex items-center justify-between gap-4 rounded-2xl bg-brand/10 px-4 py-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-ink">Прайс кабинета</p>
                    <p className="mt-0.5 text-sm font-semibold text-ink">{positions}</p>
                  </div>
                  <Link
                    href="/uslugi"
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-strong hover:underline"
                  >
                    Смотреть
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-line bg-card/55">
        <div className="container-page grid gap-3 py-5 sm:grid-cols-3 sm:gap-6">
          {trustItems.map((item) => (
            <p key={item} className="flex items-center gap-2.5 text-sm font-medium text-ink">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                <Check className="h-3.5 w-3.5" />
              </span>
              {item}
            </p>
          ))}
        </div>
      </section>

      <section className="container-page py-6">
        <p className="rounded-3xl border border-brand/15 bg-brand/5 px-5 py-4 text-base font-medium leading-relaxed text-ink sm:px-6 sm:text-lg">
          Врач принимает взрослых и детей с первого месяца жизни.
        </p>
      </section>

      <section className="container-page py-16 lg:py-24">
        <div className="grid gap-10 lg:grid-cols-[.9fr_1.1fr] lg:gap-16">
          <SectionHeading eyebrow="О кабинете" title={about.title} text={about.text} />
          <div className="grid gap-4 sm:grid-cols-2">
            {[
              {
                title: "Взрослые и дети",
                text: "Отдельные сценарии приёма и цены на первичную консультацию для взрослых и детей.",
              },
              {
                title: "Диагностика на месте",
                text: "Видеовизуализация, тимпанометрия, фиброскопия и стрептотест.",
              },
              {
                title: "Амбулаторные процедуры",
                text: "Промывания, удаление серных пробок, катетеризация и другие манипуляции.",
              },
              {
                title: "Документы и лицензия",
                text: `Медицинская деятельность по лицензии ${clinic.license.number} от ${clinic.license.date}.`,
              },
            ].map((item) => (
              <div key={item.title} className="card p-5 sm:p-6">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <Check className="h-4 w-4" />
                </span>
                <h3 className="mt-4 text-lg text-ink">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="container-page pb-16 lg:pb-24">
        <div className="card grid overflow-hidden lg:grid-cols-[.82fr_1.18fr]">
          <div className="relative min-h-[360px] overflow-hidden bg-brand/10 lg:min-h-[520px]">
            <Image
              src={doctor.photo}
              alt={`${doctor.name} — врач-оториноларинголог`}
              fill
              quality={95}
              sizes="(min-width: 1280px) 520px, (min-width: 1024px) 42vw, 100vw"
              className="object-cover object-[center_12%]"
            />
          </div>
          <div className="p-7 sm:p-10 lg:p-12">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand">Врач</p>
            <h2 className="mt-3 text-3xl leading-tight text-ink sm:text-4xl">{doctor.name}</h2>
            <p className="mt-2 text-sm font-medium text-muted">{doctor.position}</p>
            <p className="mt-5 text-base leading-relaxed text-muted">{doctor.intro}</p>

            <div className="mt-6 grid grid-cols-2 gap-3">
              {[
                { label: "ЯГМА", value: "1997–2003" },
                { label: "Ординатура", value: "2003–2005" },
                { label: "Переславская ЦРБ", value: "2005–2012" },
                { label: "Кабинет «Доктор ЛОР»", value: "с 2011" },
              ].map((fact) => (
                <div key={fact.label} className="rounded-2xl border border-line bg-bg/60 px-3.5 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{fact.label}</p>
                  <p className="mt-1 text-sm font-semibold text-ink">{fact.value}</p>
                </div>
              ))}
            </div>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/vrach" className="btn btn-ghost btn-sm">
                Подробнее о враче
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/zapis" className="btn btn-primary btn-sm">
                Записаться
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-16 lg:py-24">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionHeading
            eyebrow="Услуги и цены"
            title="Популярные услуги"
            text={`В прайсе ${positions}: консультации, диагностика и процедуры. Цены — из прайса кабинета от 14.09.2026.`}
          />
          <Link href="/uslugi" className="btn btn-ghost btn-sm hidden sm:inline-flex">
            Все услуги
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {popularServices.map((service) => {
            const minPrice = Math.min(...service.prices.map((item) => item.price));
            return (
              <Link
                key={service.slug}
                href={`/uslugi#${service.slug}`}
                className="card card-lift group flex flex-col p-5 sm:p-6"
              >
                <span className="chip w-fit">{categoryLabels[service.category]}</span>
                <h3 className="mt-3 text-lg leading-snug text-ink group-hover:text-brand">{service.name}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{service.summary}</p>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
                  <p className="text-lg font-semibold tracking-tight text-ink">
                    {service.prices.length > 1 ? "от " : ""}
                    {formatPrice(minPrice)}
                  </p>
                  <ArrowRight className="h-4 w-4 text-brand transition-transform group-hover:translate-x-1" />
                </div>
              </Link>
            );
          })}
        </div>

        <Link href="/uslugi" className="btn btn-ghost mt-5 w-full sm:hidden">
          Все услуги и цены
          <ArrowRight className="h-4 w-4" />
        </Link>
      </section>

      <section className="container-page py-16 lg:py-24">
        <SectionHeading
          eyebrow="Почему кабинет"
          title="Три факта, которые важны пациентам"
          align="center"
        />
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {advantages.map((item, index) => (
            <div
              key={item.title}
              className={
                index === 1
                  ? "panel-brand rounded-[28px] p-7 sm:p-8"
                  : "card p-7 sm:p-8"
              }
            >
              <p className={index === 1 ? "text-5xl font-semibold tracking-tight text-white" : "text-5xl font-semibold tracking-tight text-brand"}>
                {item.value}
              </p>
              <h3 className={index === 1 ? "mt-4 text-xl text-white" : "mt-4 text-xl text-ink"}>{item.title}</h3>
              <p className={index === 1 ? "mt-2 text-sm leading-relaxed text-white" : "mt-2 text-sm leading-relaxed text-muted"}>
                {item.text}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-page py-16 lg:py-24">
        <div className="panel-accent relative overflow-hidden rounded-[32px] p-7 sm:p-10 lg:p-14">
          <div className="relative grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white">Запись на приём</p>
              <h2 className="mt-3 max-w-2xl text-3xl leading-tight text-white sm:text-4xl lg:text-[2.7rem]">
                Выберите удобное время — остальное подскажем
              </h2>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-white">
                Онлайн-запись — на первичную и повторную консультацию ЛОР-врача. Сурдолог и процедуры —
                по телефону.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 lg:flex-col lg:items-stretch">
              <Link href="/zapis" className="btn justify-center bg-white text-[#1f55d6] hover:bg-white/90">
                {hero.primaryCta}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a href={contacts.phones[0].href} className="btn justify-center border-white/40 bg-[#1d4fc7] text-white hover:bg-[#1843a8]">
                <Phone className="h-4 w-4" />
                {hero.secondaryCta}
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-16 lg:py-24">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.05fr] lg:items-center lg:gap-12">
          <div>
            <SectionHeading
              eyebrow="Контакты"
              title="Найти кабинет легко"
              text="Кабинет находится в центре Переславля-Залесского, в нескольких минутах от Ростовской улицы. Приём по записи."
            />
            <div className="mt-8 grid gap-4">
              <div className="flex gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <MapPin className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">Адрес</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted">{contacts.address}</p>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <Clock className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">Режим работы</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted">{contacts.hours}</p>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <Phone className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">Телефоны</p>
                  <ul className="mt-0.5 grid gap-1 text-sm text-muted">
                    {contacts.phones.map((phone) => (
                      <li key={phone.href}>
                        <a href={phone.href} className="hover:text-brand">
                          {phone.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <Mail className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">Email</p>
                  <a href={`mailto:${contacts.email}`} className="mt-0.5 block break-all text-sm text-muted hover:text-brand">
                    {contacts.email}
                  </a>
                </div>
              </div>
            </div>
            <Link href="/kontakty" className="btn btn-ghost btn-sm mt-7">
              Контакты и схема проезда
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <a
            href={clinic.yandexMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="map-placeholder group relative flex min-h-[340px] flex-col justify-end overflow-hidden rounded-[28px] border border-line p-4 shadow-xl sm:min-h-[420px]"
          >
            <span className="sr-only">Открыть адрес кабинета на Яндекс Картах. </span>
            <div className="glass relative rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand">Схема проезда</p>
              <p className="mt-2 text-lg font-semibold text-ink">{clinic.addressShort}</p>
              <p className="mt-1 text-sm text-muted">{clinic.city}, Ярославская область</p>
              <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-accent-strong">
                Открыть в Яндекс Картах
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </span>
            </div>
          </a>
        </div>
      </section>

      <section className="container-page pb-20">
        <div className="rounded-[28px] border border-line bg-card/60 p-6 sm:p-8">
          <div className="grid gap-6 lg:grid-cols-[1fr_1fr] lg:gap-10">
            <div>
              <h2 className="text-xl text-ink">Обязательная информация</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                Лицензия, юридические реквизиты, политика обработки данных, согласие, правила записи и
                сведения о надзоре — в разделе «Информация».
              </p>
              <p className="mt-3 text-xs text-muted">
                {clinic.legalName} · ИНН {clinic.requisites.inn} · ОГРН {clinic.requisites.ogrn}
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                ["/informaciya/licenziya", "Лицензия"],
                ["/informaciya/politika", "Политика данных"],
                ["/informaciya/soglasie", "Согласие"],
                ["/informaciya/dogovor", "Договор"],
                ["/informaciya/standarty", "Стандарты помощи"],
                ["/informaciya/nadzor", "Контроль и надзор"],
              ].map(([href, label]) => (
                <Link
                  key={href}
                  href={href}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-4 py-3 text-sm font-medium text-ink transition hover:border-brand/30 hover:text-brand"
                >
                  {label}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ))}
            </div>
          </div>
          <p className="mt-6 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            <strong className="font-semibold text-ink">Имеются противопоказания.</strong> Необходима
            консультация специалиста.
          </p>
        </div>
      </section>
    </>
  );
}
