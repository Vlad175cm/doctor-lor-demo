import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, Clock, MapPin, Phone } from "@/components/icons";
import { clinic, doctor } from "@/lib/content";

export const metadata: Metadata = {
  title: "Врач",
  description:
    "Лызлов Василий Михайлович — врач-оториноларинголог, директор кабинета «Доктор ЛОР» в Переславле-Залесском. ЯГМА 1997–2003, ординатура 2003–2005, кабинет с 2011 года.",
};

export default function DoctorPage() {
  return (
    <>
      <section className="container-page pb-14 pt-10 md:pt-14 lg:pb-20">
        <nav aria-label="Хлебные крошки" className="text-xs text-muted">
          <Link href="/" className="hover:text-brand">
            Главная
          </Link>
          <span className="mx-2" aria-hidden="true">
            /
          </span>
          <span className="text-ink">Врач</span>
        </nav>

        <div className="mt-7 grid gap-8 lg:grid-cols-[.82fr_1.18fr] lg:gap-12">
          <div className="relative">
            <div className="relative aspect-[4/5] overflow-hidden rounded-[32px] border border-white/80 bg-card shadow-2xl">
              <Image
                src={doctor.photo}
                alt={`${doctor.name} — врач-оториноларинголог`}
                fill
                priority
                quality={95}
                sizes="(min-width: 1280px) 480px, (min-width: 1024px) 40vw, 92vw"
                className="object-cover object-[center_12%]"
              />
            </div>
            <div className="glass absolute -bottom-4 left-4 right-4 rounded-2xl p-3.5 sm:left-8 sm:right-8">
              <p className="text-xs font-medium uppercase tracking-wide text-brand">Стаж</p>
              <p className="mt-0.5 text-sm font-semibold text-ink">
                {doctor.experience} · {doctor.clinicSince}
              </p>
            </div>
          </div>

          <div className="pt-2 lg:pt-4">
            <p className="eyebrow">
              <span className="eyebrow-dot" />
              Врач
            </p>
            <h1 className="mt-5 text-4xl leading-[1.02] text-ink sm:text-5xl">{doctor.name}</h1>
            <p className="mt-3 text-base font-medium text-brand">{doctor.position}</p>
            <p className="lead mt-5">{doctor.intro}</p>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/zapis" className="btn btn-primary">
                Записаться на приём
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a href={clinic.phones[0].href} className="btn btn-ghost">
                <Phone className="h-4 w-4 text-brand" />
                {clinic.phones[0].label}
              </a>
            </div>

            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-line bg-card/70 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">Приём</p>
                <p className="mt-1 text-sm font-semibold text-ink">Взрослые и дети с 1 месяца</p>
              </div>
              <div className="rounded-2xl border border-line bg-card/70 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">Профиль</p>
                <p className="mt-1 text-sm font-semibold text-ink">Оториноларингология</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-line bg-card/50">
        <div className="container-page grid gap-8 py-12 lg:grid-cols-[.7fr_1.3fr] lg:gap-14 lg:py-16">
          <h2 className="text-2xl leading-tight text-ink sm:text-3xl">Образование и опыт</h2>
          <ol className="relative grid gap-6 border-l border-line pl-6">
            {doctor.facts.map((fact) => (
              <li key={fact.period} className="relative">
                <span className="absolute -left-[29px] top-1 h-2.5 w-2.5 rounded-full border-2 border-card bg-brand" />
                <p className="text-xs font-semibold uppercase tracking-wide text-brand">{fact.period}</p>
                <h3 className="mt-1 text-base font-semibold text-ink">{fact.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{fact.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="container-page py-14 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <div>
            <h2 className="text-2xl leading-tight text-ink sm:text-3xl">Чем помогает врач</h2>
            <ul className="mt-6 grid gap-3">
              {doctor.specialization.map((item) => (
                <li key={item} className="flex gap-3 text-sm leading-relaxed text-muted">
                  <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="card p-6 sm:p-8">
            <h2 className="text-xl text-ink">Записаться к врачу</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Онлайн — на первичную или повторную консультацию. Если не уверены, какой приём нужен,
              позвоните администратору.
            </p>
            <div className="mt-5 grid gap-3">
              <Link href="/zapis" className="btn btn-primary">
                Онлайн-запись
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a href={clinic.phones[0].href} className="btn btn-ghost">
                <Phone className="h-4 w-4 text-brand" />
                {clinic.phones[0].label}
              </a>
            </div>
            <div className="mt-6 grid gap-3 border-t border-line pt-5 text-sm text-muted">
              <p className="flex items-start gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                {clinic.address}
              </p>
              <p className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                Пн–Пт 10:00–19:00, Сб 10:00–16:00. Вс — выходной.
              </p>
            </div>
            <p className="mt-5 border-t border-line pt-4 text-xs leading-relaxed text-muted">
              Имеются противопоказания. Необходима консультация специалиста.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
