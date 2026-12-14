"use client";

import { useState } from "react";
import {
  AdminCard,
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  RoleBadge,
  useAdminData,
} from "@/components/admin/admin-ui";
import { adminRequest, AdminApiError } from "@/lib/admin-client";
import type { AdminRole, AdminUser } from "@/lib/admin-types";

const initialForm = { username: "", password: "", role: "admin" as AdminRole };

type EditDraft = {
  username: string;
  password: string;
  role: AdminRole;
  is_active: boolean;
};

function draftFrom(user: AdminUser): EditDraft {
  return {
    username: user.username,
    password: "",
    role: user.role,
    is_active: user.is_active,
  };
}

function usersErrorMessage(caught: unknown, fallback: string): string {
  if (!(caught instanceof AdminApiError)) {
    return fallback;
  }
  const message = caught.message;
  const hasCyrillic = /[А-Яа-яЁё]/.test(message);
  if (caught.status === 403) {
    return hasCyrillic ? message : "Действие доступно только владельцу.";
  }
  if (caught.status === 409) {
    return hasCyrillic ? message : "Не удалось выполнить действие: конфликт данных.";
  }
  return message;
}

function UserRow({
  user,
  currentUserId,
  onUpdated,
  onDeleted,
  onNotice,
}: {
  user: AdminUser;
  currentUserId: number | undefined;
  onUpdated: (next: AdminUser) => void;
  onDeleted: (id: number) => void;
  onNotice: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EditDraft>(() => draftFrom(user));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isSelf = currentUserId === user.id;

  function startEditing() {
    setDraft(draftFrom(user));
    setError("");
    setEditing(true);
  }

  async function save() {
    setError("");
    const username = draft.username.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(username)) {
      setError("Логин: латинские буквы, цифры, точка, дефис или подчёркивание.");
      return;
    }
    if (draft.password !== "" && draft.password.length < 8) {
      setError("Пароль — минимум 8 символов.");
      return;
    }

    const payload: Record<string, unknown> = {
      username,
      role: draft.role,
      is_active: draft.is_active,
    };
    if (draft.password !== "") {
      payload.password = draft.password;
    }

    setPending(true);
    try {
      const updated = await adminRequest<AdminUser>(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      onUpdated(updated);
      setDraft(draftFrom(updated));
      setEditing(false);
      onNotice("Изменения сохранены.");
    } catch (caught) {
      setError(usersErrorMessage(caught, "Не удалось сохранить пользователя."));
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (isSelf) {
      setError("Нельзя удалить собственную учётную запись.");
      return;
    }
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Удалить пользователя «${user.username}»? Действие необратимо.`)
    ) {
      return;
    }

    setError("");
    setPending(true);
    try {
      await adminRequest<null>(`/api/admin/users/${user.id}`, { method: "DELETE" });
      onDeleted(user.id);
      onNotice("Пользователь удалён.");
    } catch (caught) {
      setError(usersErrorMessage(caught, "Не удалось удалить пользователя."));
      setPending(false);
    }
  }

  return (
    <tr data-testid="user-row" data-user-id={user.id}>
      <td className="text-sm text-muted">{user.id}</td>
      <td>
        {editing ? (
          <div className="grid gap-2">
            <input
              type="text"
              className="admin-input"
              aria-label="Логин"
              autoComplete="off"
              value={draft.username}
              onChange={(event) =>
                setDraft((value) => ({ ...value, username: event.target.value }))
              }
            />
            <input
              type="password"
              className="admin-input"
              aria-label="Новый пароль"
              autoComplete="new-password"
              placeholder="Оставьте пустым, чтобы не менять"
              value={draft.password}
              onChange={(event) =>
                setDraft((value) => ({ ...value, password: event.target.value }))
              }
            />
          </div>
        ) : (
          <span className="text-sm font-semibold">{user.username}</span>
        )}
        {error ? (
          <p className="admin-error mt-2" role="alert">
            {error}
          </p>
        ) : null}
      </td>
      <td>
        {editing ? (
          <select
            className="admin-select"
            aria-label="Роль"
            value={draft.role}
            onChange={(event) =>
              setDraft((value) => ({ ...value, role: event.target.value as AdminRole }))
            }
          >
            <option value="admin">Администратор</option>
            <option value="owner">Владелец</option>
          </select>
        ) : (
          <RoleBadge role={user.role} />
        )}
      </td>
      <td>
        {editing ? (
          <label className="admin-checkbox">
            <input
              type="checkbox"
              checked={draft.is_active}
              onChange={(event) =>
                setDraft((value) => ({ ...value, is_active: event.target.checked }))
              }
            />
            Активен
          </label>
        ) : (
          <span
            className={`admin-badge ${user.is_active ? "admin-badge--completed" : "admin-badge--cancelled"}`}
          >
            {user.is_active ? "Активен" : "Неактивен"}
          </span>
        )}
      </td>
      <td>
        <div className="admin-table__actions">
          {editing ? (
            <>
              <button
                type="button"
                className="admin-btn admin-btn--primary admin-btn--small"
                disabled={pending}
                onClick={save}
              >
                Сохранить
              </button>
              <button
                type="button"
                className="admin-btn admin-btn--secondary admin-btn--small"
                disabled={pending}
                onClick={() => {
                  setDraft(draftFrom(user));
                  setError("");
                  setEditing(false);
                }}
              >
                Отмена
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="admin-btn admin-btn--secondary admin-btn--small"
                onClick={startEditing}
              >
                Изменить
              </button>
              <button
                type="button"
                className="admin-btn admin-btn--danger admin-btn--small"
                disabled={pending || isSelf}
                title={isSelf ? "Нельзя удалить собственную учётную запись" : undefined}
                onClick={remove}
              >
                Удалить
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

export function UsersClient() {
  const users = useAdminData<AdminUser[]>("/api/admin/users");
  const currentUser = useAdminData<AdminUser>("/api/admin/me");
  const [form, setForm] = useState(initialForm);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function replaceUser(next: AdminUser) {
    users.setData((current) =>
      current ? current.map((item) => (item.id === next.id ? next : item)) : current,
    );
    users.reload();
  }

  function removeUser(id: number) {
    users.setData((current) => (current ? current.filter((item) => item.id !== id) : current));
    users.reload();
  }

  async function createUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    if (!/^[A-Za-z0-9._-]+$/.test(form.username.trim())) {
      setError("Логин: латинские буквы, цифры, точка, дефис или подчёркивание.");
      return;
    }
    if (form.password.length < 8) {
      setError("Пароль — минимум 8 символов.");
      return;
    }

    setCreating(true);
    try {
      await adminRequest<AdminUser>("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({
          username: form.username.trim(),
          password: form.password,
          role: form.role,
        }),
      });
      setNotice("Пользователь создан.");
      setForm(initialForm);
      users.reload();
    } catch (caught) {
      setError(
        usersErrorMessage(caught, "Не удалось создать пользователя."),
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <AdminPageHeader
        title="Пользователи"
        description="Доступ в админ-панель. Раздел виден только владельцу."
      />

      <AdminCard className="mb-4">
        <div className="admin-card__head">
          <h2 className="admin-card__title">Новый пользователь</h2>
        </div>
        <form onSubmit={createUser}>
          <div className="admin-form-grid">
            <div className="admin-field">
              <label className="admin-label" htmlFor="user-username">
                Логин
              </label>
              <input
                id="user-username"
                type="text"
                className="admin-input"
                autoComplete="off"
                value={form.username}
                onChange={(event) => setForm((value) => ({ ...value, username: event.target.value }))}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="user-password">
                Пароль
              </label>
              <input
                id="user-password"
                type="password"
                className="admin-input"
                autoComplete="new-password"
                minLength={8}
                value={form.password}
                onChange={(event) => setForm((value) => ({ ...value, password: event.target.value }))}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="user-role">
                Роль
              </label>
              <select
                id="user-role"
                className="admin-select"
                value={form.role}
                onChange={(event) =>
                  setForm((value) => ({ ...value, role: event.target.value as AdminRole }))
                }
              >
                <option value="admin">Администратор</option>
                <option value="owner">Владелец</option>
              </select>
            </div>
            <div className="flex items-end">
              <button type="submit" className="admin-btn admin-btn--primary" disabled={creating}>
                {creating ? "Создаём…" : "Создать"}
              </button>
            </div>
          </div>

          {error ? <p className="admin-error mt-3">{error}</p> : null}
          {notice ? <p className="admin-success mt-3">{notice}</p> : null}
        </form>
      </AdminCard>

      {users.error ? (
        <ErrorBlock message={users.error} onRetry={users.reload} />
      ) : users.loading && !users.data ? (
        <LoadingBlock label="Загружаем пользователей…" />
      ) : (users.data ?? []).length === 0 ? (
        <EmptyBlock>Пользователей нет.</EmptyBlock>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Логин</th>
                <th>Роль</th>
                <th>Статус</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {(users.data ?? []).map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  currentUserId={currentUser.data?.id}
                  onUpdated={replaceUser}
                  onDeleted={removeUser}
                  onNotice={setNotice}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
