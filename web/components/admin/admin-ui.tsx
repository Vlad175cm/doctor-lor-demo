"use client";

import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { AdminApiError, adminRequest } from "@/lib/admin-client";
import {
  applyAdminDataSet,
  beginAdminLoad,
  createAdminDataState,
  failAdminLoad,
  finishAdminLoad,
  selectAdminDataView,
  type AdminDataState,
} from "@/lib/admin-data";
import type { AdminRole, AppointmentStatus } from "@/lib/admin-types";
import { statusLabels, statusTone } from "@/lib/admin-format";

export function useAdminData<T>(path: string, reloadKey = 0) {
  const [state, setState] = useState<AdminDataState<T>>(() =>
    createAdminDataState(path),
  );
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    setState((previous) => beginAdminLoad(previous, path));

    async function load() {
      await Promise.resolve();
      if (cancelled) return;

      try {
        const result = await adminRequest<T>(path);
        if (!cancelled) {
          setState((previous) => finishAdminLoad(previous, path, result));
        }
      } catch (caught: unknown) {
        if (!cancelled) {
          setState((previous) =>
            failAdminLoad(
              previous,
              path,
              caught instanceof AdminApiError
                ? caught.message
                : "Не удалось загрузить данные. Попробуйте ещё раз.",
            ),
          );
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [path, version, reloadKey]);

  const setData = useCallback<Dispatch<SetStateAction<T | null>>>(
    (action) => {
      setState((previous) => applyAdminDataSet(previous, path, action));
    },
    [path],
  );

  const view = selectAdminDataView(state, path);

  return {
    data: view.data,
    setData,
    error: view.error,
    loading: view.loading,
    reload,
  };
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
