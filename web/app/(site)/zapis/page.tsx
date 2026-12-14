import type { Metadata } from "next";
import { BookingForm } from "@/components/booking-form";
import { BookingPrices } from "@/components/booking-prices";
import { ArrowRight, Clock, MapPin, Phone } from "@/components/icons";
import { buildDays, dateInTimezone } from "@/lib/booking";
import { clinic, services } from "@/lib/content";

// The date strip must start from the request date, not the build date.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Запись на приём",
  description:
    "Онлайн-запись на первичную и повторную консультацию ЛОР-врача в кабинете «Доктор ЛОР» в Переславле-Залесском. Дети принимаются с 1 месяца.",
};

const consultations = services.filter(
  (service) => service.category === "consultations" && service.bookableOnline,
);

export default function BookingPage() {
  const todayIso = dateInTimezone(new Date());
  const days = buildDays(todayIso);

  return (
    <>
      <section className="container-page pb-10 pt-10 md:pt-14">
        <p className="eyebrow">
          <span className="eyebrow-dot" />
          Консультации
        </p>
        <h1 className="mt-5 text-4xl leading-[1.02] text-ink sm:text-5xl lg:text-6xl">Запись на приём</h1>
        <p className="lead mt-5 max-w-2xl">
          Выберите приём, удобную дату и время. Запись занимает около минуты; если что-то не
          получается — позвоните, администратор поможет.
        </p>
      </section>

      <section className="container-page pb-16">
        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,.75fr)]">
          <BookingForm phone={clinic.phones[0]} address={clinic.address} days={days} todayIso={todayIso} />

          <div className="grid min-w-0 content-start gap-6">
            <div className="card p-6 sm:p-7">
              <h2 className="text-2xl text-ink">Позвонить в кабинет</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                Приём по записи. Для процедур может потребоваться предварительная консультация
                врача.
              </p>
              <div className="mt-5 grid gap-2.5">
                {clinic.phones.map((phone) => (
                  <a
                    key={phone.href}
                    href={phone.href}
                    className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-bg/60 px-4 py-3 text-sm font-semibold text-ink transition hover:border-brand/30 hover:text-brand"
                  >
                    <span className="flex items-center gap-2.5">
                      <Phone className="h-4 w-4 text-brand" />
                      {phone.label}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </a>
                ))}
              </div>
              <div className="mt-6 grid gap-3 border-t border-line pt-5 text-sm text-muted">
                <p className="flex items-start gap-2.5">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                  Пн–Пт 10:00–19:00, Сб 10:00–16:00. Вс — выходной.
                </p>
                <p className="flex items-start gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                  {clinic.address}
                </p>
              </div>
            </div>

            <BookingPrices fallback={consultations} />
          </div>
        </div>
      </section>

      <section className="container-page pb-20">
        <div className="rounded-[28px] border border-line bg-card/60 p-6 text-sm leading-relaxed text-muted sm:p-8">
          <p>
            Дети принимаются с 1 месяца. При записи ребёнка понадобятся дата рождения и ФИО
            законного представителя. Для первичного приёма можно выбрать детскую или взрослую
            консультацию.
          </p>
          <p className="mt-3">
            <strong className="font-semibold text-ink">Имеются противопоказания.</strong> Необходима
            консультация специалиста.
          </p>
        </div>
      </section>
    </>
  );
}
