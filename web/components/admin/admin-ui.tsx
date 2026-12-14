"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AdminApiError, adminRequest } from "@/lib/admin-client";
import type { AdminRole, AppointmentStatus } from "@/lib/admin-types";
import { statusLabels, statusTone } from "@/lib/admin-format";

export function useAdminData<T>(path: string, reloadKey = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);

      try {
        const result = await adminRequest<T>(path);
        if (!cancelled) {
          setData(result);
          setError(null);
        }
      } catch (caught: unknown) {
        if (!cancelled) {
          setError(
            caught instanceof AdminApiError
              ? caught.message
              : "Не удалось загрузить данные. Попробуйте ещё раз.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [path, version, reloadKey]);

  return { data, setData, error, loading, reload };
}

export function AdminPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="admin-page-head">
      <div>
        <h1 className="admin-page-title">{title}</h1>
        {description ? <p className="admin-page-subtitle">{description}</p> : null}
      </div>
      {actions ? <div className="admin-actions">{actions}</div> : null}
    </div>
  );
}

export function AdminCard({
  children,
  className = "",
  pad = true,
}: {
  children: ReactNode;
  className?: string;
  pad?: boolean;
}) {
  return <section className={`admin-card${pad ? " admin-card--pad" : ""} ${className}`.trim()}>{children}</section>;
}

export function LoadingBlock({ label = "Загружаем данные…" }: { label?: string }) {
  return (
    <div className="admin-loading" role="status">
      {label}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="admin-card admin-card--pad" role="alert">
      <p className="admin-error">{message}</p>
      {onRetry ? (
        <button type="button" className="admin-btn admin-btn--secondary mt-3" onClick={onRetry}>
          Повторить
        </button>
      ) : null}
    </div>
  );
}

export function EmptyBlock({ children }: { children: ReactNode }) {
  return <div className="admin-empty">{children}</div>;
}

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  return <span className={`admin-badge admin-badge--${statusTone[status]}`}>{statusLabels[status]}</span>;
}

export function RoleBadge({ role }: { role: AdminRole }) {
  return (
    <span className={`admin-badge admin-badge--${role}`}>
      {role === "owner" ? "Владелец" : "Администратор"}
    </span>
  );
}
