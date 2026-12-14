"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAccessibility } from "@/components/accessibility-context";
import { Accessibility, ArrowRight, Close, Menu, Phone } from "@/components/icons";

const navigation = [
  { href: "/vrach", label: "Врач" },
  { href: "/uslugi", label: "Услуги" },
  { href: "/zapis", label: "Запись" },
  { href: "/informaciya", label: "Информация" },
  { href: "/kontakty", label: "Контакты" },
];

function isActive(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

export function SiteHeader({
  primaryPhone,
}: {
  primaryPhone: { label: string; href: string };
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { open: accessibilityOpen, openPanel: openAccessibilityPanel } = useAccessibility();
  const desktopAccessibilityRef = useRef<HTMLButtonElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        // The menu trigger stays visible after the panel closes.
        mobileMenuButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-card/85 backdrop-blur-xl">
      <div className="container-page flex h-[72px] items-center gap-3">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-3 rounded-lg"
          onClick={() => setOpen(false)}
        >
          <Image
            src="/images/logo-mark.jpg"
            alt=""
            width={648}
            height={280}
            priority
            className="h-10 w-auto rounded-md sm:h-11"
          />
          <span className="sr-only">Доктор ЛОР — на главную. </span>
          <span className="hidden max-w-[170px] text-xs leading-snug text-muted xl:block">
            ЛОР-кабинет
            <br />
            в Переславле-Залесском
          </span>
        </Link>

        <nav className="ml-auto hidden items-center gap-1 lg:flex" aria-label="Основная навигация">
          {navigation.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  active ? "bg-brand/10 text-brand" : "text-ink/80 hover:bg-brand/5 hover:text-brand"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <button
          ref={desktopAccessibilityRef}
          type="button"
          onClick={() => openAccessibilityPanel(desktopAccessibilityRef.current)}
          aria-label="Для слабовидящих"
          aria-haspopup="dialog"
          aria-expanded={accessibilityOpen}
          aria-controls="accessibility-panel"
          className="hidden items-center gap-2 rounded-full border border-line bg-card px-3 py-2 text-sm font-medium text-ink transition hover:border-brand/30 hover:text-brand lg:inline-flex xl:px-4"
        >
          <Accessibility className="h-4 w-4 text-brand" />
          <span className="hidden xl:inline">Для слабовидящих</span>
        </button>

        <Link href="/zapis" className="btn btn-primary btn-sm ml-auto shrink-0 lg:ml-2">
          Записаться
          <ArrowRight className="hidden h-4 w-4 sm:block" />
        </Link>

        <button
          ref={mobileMenuButtonRef}
          type="button"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card text-ink lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-navigation"
          onClick={() => setOpen((value) => !value)}
        >
          <span className="sr-only">{open ? "Закрыть меню" : "Открыть меню"}</span>
          {open ? <Close className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      <div
        id="mobile-navigation"
        hidden={!open}
        className="border-t border-line bg-card/95 backdrop-blur-xl lg:hidden"
      >
        <nav className="container-page grid gap-1 py-4" aria-label="Мобильная навигация">
          {navigation.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={`rounded-2xl px-4 py-3 text-base font-medium ${
                  active ? "bg-brand/10 text-brand" : "text-ink hover:bg-bg"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={accessibilityOpen}
            aria-controls="accessibility-panel"
            className="mt-2 flex items-center gap-3 rounded-2xl border border-line px-4 py-3 text-left text-sm font-semibold text-ink"
            onClick={() => {
              // Closing the menu hides this button; the burger stays visible and
              // receives focus when the panel closes.
              setOpen(false);
              openAccessibilityPanel(mobileMenuButtonRef.current);
            }}
          >
            <Accessibility className="h-4 w-4 text-brand" />
            Для слабовидящих
          </button>
          <a
            href={primaryPhone.href}
            className="flex items-center gap-3 rounded-2xl bg-bg px-4 py-3 text-sm font-semibold text-ink"
            onClick={() => setOpen(false)}
          >
            <Phone className="h-4 w-4 text-brand" />
            {primaryPhone.label}
          </a>
        </nav>
      </div>
    </header>
  );
}
