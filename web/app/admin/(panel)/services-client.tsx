"use client";

import { useState } from "react";
import {
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  useAdminData,
} from "@/components/admin/admin-ui";
import { adminRequest, AdminApiError } from "@/lib/admin-client";
import type { AdminService } from "@/lib/admin-types";
import { formatPrice } from "@/lib/admin-format";

type Draft = {
  name: string;
  price: string;
  duration_min: string;
  is_bookable_online: boolean;
  is_active: boolean;
};

function draftFrom(service: AdminService): Draft {
  return {
    name: service.name,
    price: String(service.price),
    duration_min: String(service.duration_min),
    is_bookable_online: service.is_bookable_online,
    is_active: service.is_active,
  };
}

const emptyCreateForm = {
  categoryId: "",
  slug: "",
  code: "",
  name: "",
  price: "",
  duration: "30",
  bookable: false,
  active: true,
};

function ServiceRow({
  service,
  onUpdated,
  onDeleted,
  onNotice,
}: {
  service: AdminService;
  onUpdated: (next: AdminService) => void;
  onDeleted: (id: number) => void;
  onNotice: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(service));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setError("");
    const price = Number(draft.price);
    const duration = Number(draft.duration_min);
    if (!draft.name.trim()) {
      setError("Название не может быть пустым.");
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setError("Цена должна быть больше нуля.");
      return;
    }
    if (!Number.isInteger(duration) || duration < 10 || duration > 120) {
      setError("Длительность — от 10 до 120 минут.");
      return;
    }

    setPending(true);
    try {
      const updated = await adminRequest<AdminService>(`/api/admin/services/${service.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: draft.name.trim(),
          price,
          duration_min: duration,
          is_bookable_online: draft.is_bookable_online,
          is_active: draft.is_active,
        }),
      });
      onUpdated(updated);
      setDraft(draftFrom(updated));
      setEditing(false);
      onNotice("Изменения сохранены.");
    } catch (caught) {
      setError(caught instanceof AdminApiError ? caught.message : "Не удалось сохранить услугу.");
    } finally {
      setPending(false);
    }
  }

  async function toggleActive() {
    setError("");
    setPending(true);
    try {
      const updated = await adminRequest<AdminService>(`/api/admin/services/${service.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: !service.is_active }),
      });
      onUpdated(updated);
      onNotice(updated.is_active ? "Услуга активирована." : "Услуга деактивирована.");
    } catch (caught) {
      setError(caught instanceof AdminApiError ? caught.message : "Не удалось изменить услугу.");
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Удалить услугу «${service.name}»? Действие необратимо.`)
    ) {
      return;
    }

    setError("");
    setPending(true);
    try {
      await adminRequest<null>(`/api/admin/services/${service.id}`, { method: "DELETE" });
      onDeleted(service.id);
      onNotice("Услуга удалена.");
    } catch (caught) {
      setError(caught instanceof AdminApiError ? caught.message : "Не удалось удалить услугу.");
      setPending(false);
    }
  }

  return (
    <tr data-testid="service-row">
      <td>
        {editing ? (
          <input
            type="text"
            className="admin-input"
            aria-label="Название услуги"
            value={draft.name}
            onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))}
          />
        ) : (
          <>
            <span className="block text-sm font-semibold text-ink">{service.name}</span>
            <span className="mt-1 block text-xs text-muted">
              <span className="admin-code">{service.code}</span> · {service.slug}
            </span>
          </>
        )}
        {error ? <p className="admin-error mt-2">{error}</p> : null}
      </td>
      <td className="admin-nowrap align-middle text-sm">{service.category_name}</td>
      <td className="admin-nowrap">
        {editing ? (
          <input
            type="number"
            min="1"
            step="0.01"
            className="admin-input"
            style={{ width: 110 }}
            aria-label="Цена"
            value={draft.price}
            onChange={(event) => setDraft((value) => ({ ...value, price: event.target.value }))}
          />
        ) : (
          <span className="text-sm font-semibold">{formatPrice(service.price)}</span>
        )}
      </td>
      <td className="admin-nowrap">
        {editing ? (
          <input
            type="number"
            min="10"
            max="120"
            step="1"
            className="admin-input"
            style={{ width: 90 }}
            aria-label="Длительность"
            value={draft.duration_min}
            onChange={(event) =>
              setDraft((value) => ({ ...value, duration_min: event.target.value }))
            }
          />
        ) : (
          <span className="text-sm">{service.duration_min} мин</span>
        )}
      </td>
      <td>
        {editing ? (
          <label className="admin-checkbox">
            <input
              type="checkbox"
              checked={draft.is_bookable_online}
              onChange={(event) =>
                setDraft((value) => ({ ...value, is_bookable_online: event.target.checked }))
              }
            />
            Онлайн
          </label>
        ) : (
          <span className={`admin-badge ${service.is_bookable_online ? "admin-badge--confirmed" : "admin-badge--neutral"}`}>
            {service.is_bookable_online ? "Онлайн" : "По телефону"}
          </span>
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
            Активна
          </label>
        ) : (
          <span className={`admin-badge ${service.is_active ? "admin-badge--completed" : "admin-badge--cancelled"}`}>
            {service.is_active ? "Активна" : "Выключена"}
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
                  setDraft(draftFrom(service));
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
                onClick={() => {
                  // The parent may have replaced the row after a toggle; the
                  // initial draft state would otherwise save stale flags.
                  setDraft(draftFrom(service));
                  setError("");
                  setEditing(true);
                }}
              >
                Изменить
              </button>
              <button
                type="button"
                className="admin-btn admin-btn--secondary admin-btn--small"
                disabled={pending}
                onClick={toggleActive}
              >
                {service.is_active ? "Деактивировать" : "Активировать"}
              </button>
              {!service.seed_managed ? (
                <button
                  type="button"
                  className="admin-btn admin-btn--danger admin-btn--small"
                  disabled={pending}
                  onClick={remove}
                >
                  Удалить
                </button>
              ) : null}
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

export function ServicesClient() {
  const services = useAdminData<AdminService[]>("/api/admin/services");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [create, setCreate] = useState(emptyCreateForm);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const categories = Array.from(
    new Map(
      (services.data ?? []).map((service) => [
        service.category_id,
        { id: service.category_id, name: service.category_name },
      ]),
    ).values(),
  );

  function replace(service: AdminService) {
    services.setData((current) =>
      current ? current.map((item) => (item.id === service.id ? service : item)) : current,
    );
  }

  function removeService(id: number) {
    services.setData((current) => (current ? current.filter((item) => item.id !== id) : current));
  }

  async function createService(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError("");
    setError("");

    if (!create.categoryId) {
      setCreateError("Выберите категорию.");
      return;
    }
    if (!create.slug.trim() || !create.code.trim() || !create.name.trim()) {
      setCreateError("Заполните адрес, код и название.");
      return;
    }
    const price = Number(create.price);
    const duration = Number(create.duration);
    if (!Number.isFinite(price) || price <= 0) {
      setCreateError("Цена должна быть больше нуля.");
      return;
    }
    if (!Number.isInteger(duration) || duration < 10 || duration > 120) {
      setCreateError("Длительность — от 10 до 120 минут.");
      return;
    }

    setCreating(true);
    try {
      await adminRequest<AdminService>("/api/admin/services", {
        method: "POST",
        body: JSON.stringify({
          category_id: Number(create.categoryId),
          slug: create.slug.trim(),
          code: create.code.trim(),
          name: create.name.trim(),
          price,
          duration_min: duration,
          is_bookable_online: create.bookable,
          is_active: create.active,
          sort_order: 0,
        }),
      });
      setNotice("Услуга добавлена.");
      setCreate((value) => ({ ...emptyCreateForm, categoryId: value.categoryId }));
      services.reload();
    } catch (caught) {
      setCreateError(caught instanceof AdminApiError ? caught.message : "Не удалось создать услугу.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <AdminPageHeader
        title="Услуги и цены"
        description="Прайс клиники. Цены и длительности меняются точечно; seed-услуги деактивируются, а не удаляются."
      />

      {error ? <p className="admin-error mb-4">{error}</p> : null}
      {notice ? <p className="admin-success mb-4">{notice}</p> : null}

      <details className="admin-details mb-4" open={false}>
        <summary>Добавить услугу</summary>
        <form onSubmit={createService}>
          <div className="admin-form-grid">
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service-category">
                Категория
              </label>
              <select
                id="new-service-category"
                className="admin-select"
                value={create.categoryId}
                onChange={(event) =>
                  setCreate((value) => ({ ...value, categoryId: event.target.value }))
                }
                required
              >
                <option value="">Выберите</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service-slug">
                Адрес (slug)
              </label>
              <input
                id="new-service-slug"
                type="text"
                className="admin-input"
                placeholder="consultation-new"
                value={create.slug}
                onChange={(event) => setCreate((value) => ({ ...value, slug: event.target.value }))}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service-code">
                Код
              </label>
              <input
                id="new-service-code"
                type="text"
                className="admin-input"
                value={create.code}
                onChange={(event) => setCreate((value) => ({ ...value, code: event.target.value }))}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service-name">
                Название
              </label>
              <input
                id="new-service-name"
                type="text"
                className="admin-input"
                value={create.name}
                onChange={(event) => setCreate((value) => ({ ...value, name: event.target.value }))}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service-price">
                Цена, ₽
              </label>
              <input
                id="new-service-price"
                type="number"
                min="1"
                step="0.01"
                className="admin-input"
                value={create.price}
                onChange={(event) => setCreate((value) => ({ ...value, price: event.target.value }))}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service-duration">
                Длительность, мин
              </label>
              <input
                id="new-service-duration"
                type="number"
                min="10"
                max="120"
                step="1"
                className="admin-input"
                value={create.duration}
                onChange={(event) =>
                  setCreate((value) => ({ ...value, duration: event.target.value }))
                }
                required
              />
            </div>
            <label className="admin-checkbox mb-2">
              <input
                type="checkbox"
                checked={create.bookable}
                onChange={(event) =>
                  setCreate((value) => ({ ...value, bookable: event.target.checked }))
                }
              />
              Доступна онлайн
            </label>
            <label className="admin-checkbox mb-2">
              <input
                type="checkbox"
                checked={create.active}
                onChange={(event) => setCreate((value) => ({ ...value, active: event.target.checked }))}
              />
              Активна
            </label>
          </div>

          {createError ? <p className="admin-error mt-3">{createError}</p> : null}

          <button type="submit" className="admin-btn admin-btn--primary mt-3" disabled={creating}>
            {creating ? "Создаём…" : "Создать услугу"}
          </button>
        </form>
      </details>

      {services.error ? (
        <ErrorBlock message={services.error} onRetry={services.reload} />
      ) : services.loading && !services.data ? (
        <LoadingBlock label="Загружаем прайс…" />
      ) : (services.data ?? []).length === 0 ? (
        <EmptyBlock>Услуг пока нет.</EmptyBlock>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Услуга</th>
                <th>Категория</th>
                <th>Цена</th>
                <th>Длительность</th>
                <th>Онлайн-запись</th>
                <th>Статус</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {(services.data ?? []).map((service) => (
                <ServiceRow
                  key={service.id}
                  service={service}
                  onUpdated={replace}
                  onDeleted={removeService}
                  onNotice={(message) => {
                    setError("");
                    setNotice(message);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
