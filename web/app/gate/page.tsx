import type { Metadata } from "next";
import Image from "next/image";
import { GateForm } from "@/app/gate/gate-form";
import { clinic } from "@/lib/content";
import { Check, MapPin } from "@/components/icons";

export const metadata: Metadata = {
  title: "Вход на сайт",
  description: "Закрытая версия сайта кабинета «Доктор ЛОР».",
};

const sitePoints = [
  "Публичные страницы и прайс",
  "Онлайн-запись на первичную и повторную консультацию",
  "Документы и обязательная информация",
];

export default function GatePage() {
  return (
    <main className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-8 sm:py-12">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-20 top-10 h-72 w-72 rounded-full bg-brand/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-accent/15 blur-3xl"
      />

      <div className="card relative grid w-full max-w-4xl overflow-hidden lg:grid-cols-[1.02fr_.98fr]">
        <section className="panel-brand relative hidden flex-col justify-between p-10 lg:flex">
          <div>
            <div className="inline-flex rounded-2xl bg-white p-3 shadow-lg">
              <Image
                src="/images/logo-mark.jpg"
                alt="Логотип «Доктор ЛОР»"
                width={648}
                height={280}
                priority
                className="h-10 w-auto rounded"
              />
            </div>
            <p className="mt-10 text-sm font-medium uppercase tracking-[0.18em] text-white">
              Переславль-Залесский
            </p>
            <p className="mt-3 text-4xl leading-tight tracking-tight">
              ЛОР-кабинет
              <br />
              «Доктор ЛОР»
            </p>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-white">
              Взрослые и дети. Консультации, диагностика и амбулаторные процедуры.
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white">Что внутри</p>
            <ul className="mt-3 grid gap-2.5 text-sm text-white">
              {sitePoints.map((point) => (
                <li key={point} className="flex items-center gap-2.5">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/15">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  {point}
                </li>
              ))}
            </ul>
            <p className="mt-8 flex items-start gap-2 text-xs leading-relaxed text-white">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {clinic.address}
            </p>
          </div>
        </section>

        <section className="p-6 sm:p-10 lg:p-12">
          <div className="lg:hidden">
            <Image
              src="/images/logo-mark.jpg"
              alt="Логотип «Доктор ЛОР»"
              width={648}
              height={280}
              priority
              className="h-10 w-auto rounded"
            />
          </div>

          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.14em] text-brand lg:mt-0">
            Закрытый доступ
          </p>
          <h1 className="mt-3 text-3xl leading-tight text-ink sm:text-4xl">Вход на сайт</h1>
          <p className="lead mt-3 text-base sm:text-lg">
            Введите пароль, чтобы перейти на сайт.
          </p>

          <GateForm />
        </section>
      </div>
    </main>
  );
}
