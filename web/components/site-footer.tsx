import Image from "next/image";
import Link from "next/link";
import { clinic, legalPages } from "@/lib/content";
import { Clock, Mail, MapPin, Phone } from "@/components/icons";

const footerNavigation = [
  { href: "/vrach", label: "Врач" },
  { href: "/uslugi", label: "Услуги и цены" },
  { href: "/zapis", label: "Запись на приём" },
  { href: "/informaciya", label: "Информация" },
  { href: "/kontakty", label: "Контакты" },
  { href: "/karta-sajta", label: "Карта сайта" },
];

const legalNavigation = legalPages.filter((page) =>
  ["politika", "soglasie", "dogovor", "licenziya", "nadzor", "standarty"].includes(page.slug),
);

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line bg-card/70">
      <div className="container-page grid gap-10 py-12 md:grid-cols-2 lg:grid-cols-[1.25fr_.8fr_.9fr_1fr] lg:gap-8 lg:py-16">
        <div>
          <Link href="/" className="inline-flex rounded-lg" aria-label="Доктор ЛОР — на главную">
            <Image
              src="/images/logo-mark.jpg"
              alt="Логотип «Доктор ЛОР»"
              width={648}
              height={280}
              className="h-12 w-auto rounded-md"
            />
          </Link>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">
            Амбулаторная оториноларингология для взрослых и детей. Переславль-Залесский,
            Ярославская область.
          </p>
        </div>

        <div>
          <h2 className="text-sm font-semibold text-ink">Разделы</h2>
          <ul className="mt-4 grid gap-2.5 text-sm text-muted">
            {footerNavigation.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="transition-colors hover:text-brand">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-semibold text-ink">Документы</h2>
          <ul className="mt-4 grid gap-2.5 text-sm text-muted">
            {legalNavigation.map((page) => (
              <li key={page.slug}>
                <Link href={`/informaciya/${page.slug}`} className="transition-colors hover:text-brand">
                  {page.title}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/informaciya/vakansii" className="transition-colors hover:text-brand">
                Вакансии
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-semibold text-ink">Контакты</h2>
          <ul className="mt-4 grid gap-3 text-sm text-muted">
            <li className="flex gap-2.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
              <span>{clinic.address}</span>
            </li>
            {clinic.phones.map((phone) => (
              <li key={phone.href} className="flex gap-2.5">
                <Phone className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                <a href={phone.href} className="transition-colors hover:text-brand">
                  {phone.label}
                </a>
              </li>
            ))}
            <li className="flex gap-2.5">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
              <a href={`mailto:${clinic.email}`} className="break-all transition-colors hover:text-brand">
                {clinic.email}
              </a>
            </li>
            <li className="flex gap-2.5">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
              <span>
                Пн–Пт 10:00–19:00, Сб 10:00–16:00.
                <br />
                Вс — выходной.
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-line">
        <div className="container-page grid gap-4 py-6 text-xs leading-relaxed text-muted">
          <div className="rounded-2xl border border-line bg-bg/70 px-4 py-3">
            <strong className="font-semibold text-ink">Имеются противопоказания.</strong> Необходима
            консультация специалиста.
          </div>
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <p>
              © {new Date().getFullYear()} {clinic.legalName}. Лицензия {clinic.license.number} от{" "}
              {clinic.license.date}.
            </p>
            <p>
              <Link href="/informaciya" className="text-brand underline underline-offset-2 hover:text-brand-strong">
                Обязательная информация
              </Link>
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
