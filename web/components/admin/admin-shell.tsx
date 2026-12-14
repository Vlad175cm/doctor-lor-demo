"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Close, Menu } from "@/components/icons";
import { AdminApiError, adminRequest, setAdminBasePath } from "@/lib/admin-client";
import type { AdminUser } from "@/lib/admin-types";

type NavItem = {
  path: string;
  label: string;
  exact?: boolean;
  ownerOnly?: boolean;
};

const navigation: NavItem[] = [
  { path: "", label: "Обзор", exact: true },
  { path: "/calendar", label: "Календарь" },
  { path: "/appointments", label: "Записи" },
  { path: "/schedule", label: "Расписание" },
  { path: "/services", label: "Услуги" },
  { path: "/content", label: "Контент" },
  { path: "/notifications", label: "Уведомления" },
  { path: "/users", label: "Пользователи", ownerOnly: true },
  { path: "/audit", label: "Аудит", ownerOnly: true },
];

const roleLabels: Record<AdminUser["role"], string> = {
  owner: "Владелец",
  admin: "Администратор",
};

function isActive(pathname: string, href: string, exact: boolean | undefined): boolean {
  if (exact) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShell({
  initialUser,
  basePath,
  children,
}: {
  initialUser: AdminUser;
  basePath: string;
  children: React.ReactNode;
}) {
  // Child client components issue requests after this render; keep their
  // expired-session redirect on the secret path without exposing it publicly.
  setAdminBasePath(basePath);

  const pathname = usePathname();
  const [user, setUser] = useState(initialUser);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // The sidebar is a drawer only below the CSS breakpoint; on desktop it is
  // always visible and must stay keyboard/screen-reader reachable.
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px)");
    const sync = () => setIsMobile(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    let cancelled = false;
    adminRequest<AdminUser>("/api/admin/me")
      .then((next) => {
        if (!cancelled) setUser(next);
      })
      .catch((error: unknown) => {
        if (
          !cancelled &&
          error instanceof AdminApiError &&
          error.status === 401 &&
          typeof window !== "undefined"
        ) {
          window.location.replace(`${basePath}/login`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [basePath]);

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  async function onLogout() {
    setLoggingOut(true);
    try {
      const response = await fetch("/api/admin/logout", { method: "POST" });
      if (!response.ok) {
        // The JSON route failed: use the server-side GET fallback, which
        // always clears the HttpOnly cookie before redirecting.
        window.location.replace(`${basePath}/logout`);
        return;
      }
    } catch {
      window.location.replace(`${basePath}/logout`);
      return;
    }
    window.location.replace(`${basePath}/login`);
  }

  const items = navigation.filter((item) => !item.ownerOnly || user.role === "owner");
  const sidebarHidden = isMobile && !menuOpen;

  return (
    <div className="admin-shell">
      {menuOpen ? (
        <button
          type="button"
          className="admin-backdrop"
          aria-label="Закрыть меню"
          onClick={() => setMenuOpen(false)}
        />
      ) : null}

      <aside
        id="admin-sidebar"
        className={`admin-sidebar${menuOpen ? " admin-sidebar--open" : ""}`}
        aria-label="Навигация админ-панели"
        aria-hidden={sidebarHidden ? true : undefined}
        inert={sidebarHidden}
      >
        <div className="admin-sidebar__brand">
          <strong>Доктор ЛОР</strong>
          <span>Админ-панель</span>
        </div>

        <nav className="admin-sidebar__nav">
          {items.map((item) => {
            const href = `${basePath}${item.path}`;
            const active = isActive(pathname, href, item.exact);
            return (
              <Link
                key={href}
                href={href}
                className="admin-nav-link"
                aria-current={active ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                <span className="admin-nav-link__dot" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="admin-sidebar__footer">
          <div className="admin-sidebar__user">
            <strong>{user.username || "Сотрудник"}</strong>
            <span>{roleLabels[user.role]}</span>
          </div>
          <div className="admin-sidebar__links">
            <Link href="/">На сайт</Link>
            <button type="button" onClick={onLogout} disabled={loggingOut}>
              {loggingOut ? "Выходим…" : "Выйти"}
            </button>
          </div>
        </div>
      </aside>

      <div className="admin-frame">
        <header className="admin-mobilebar">
          <button
            ref={menuButtonRef}
            type="button"
            aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}
            aria-expanded={menuOpen}
            aria-controls="admin-sidebar"
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <Close className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <strong>Доктор ЛОР · Админка</strong>
        </header>

        <main className="admin-content">{children}</main>
      </div>
    </div>
  );
}
