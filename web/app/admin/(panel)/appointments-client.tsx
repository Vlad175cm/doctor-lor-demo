"use client";

import { useState } from "react";
import {
  AdminCard,
  AdminPageHeader,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  StatusBadge,
  useAdminData,
} from "@/components/admin/admin-ui";
import { TimeInput } from "@/components/admin/time-input";
import { adminRequest, AdminApiError } from "@/lib/admin-client";
import type {
  AdminAppointment,
  AdminService,
  AppointmentStatus,
  PatientType,
} from "@/lib/admin-types";
import {
  formatDate,
  formatPrice,
  formatTime,
  moscowDateValue,
  statusLabels,
  todayInMoscow,
} from "@/lib/admin-format";

const statusOptions: AppointmentStatus[] = ["confirmed", "completed", "no_show", "cancelled"];

function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) {
    return `+7${digits.slice(1)}`;
  }
  if (digits.length === 11 && digits.startsWith("7")) {
    return `+${digits}`;
  }
  if (digits.length === 10) {
    return `+7${digits}`;
  }
  return value.trim();
}

function AppointmentRow({
  appointment,
  onChanged,
  onError,
}: {
  appointment: AdminAppointment;
  onChanged: (next: AdminAppointment) => void;
  onError: (message: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDate, setMoveDate] = useState(moscowDateValue(appointment.start_at));
  const [moveTime, setMoveTime] = useState(formatTime(appointment.start_at));

  async function patch(payload: Record<string, unknown>) {
    setPending(true);
    onError("");
    try {
      const updated = await adminRequest<AdminAppointment>(
        `/api/admin/appointments/${appointment.id}`,
        { method: "PATCH", body: JSON.stringify(payload) },
      );
      onChanged(updated);
      // Reopening the move form must show the saved slot, not the old one.
      setMoveDate(moscowDateValue(updated.start_at));
      setMoveTime(formatTime(updated.start_at));
      setMoveOpen(false);
    } catch (caught) {
      onError(
        caught instanceof AdminApiError ? caught.message : "Не удалось изменить запись.",
      );
    } finally {
      setPending(false);
    }
  }

  async function move(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!moveDate || !moveTime) {
      onError("Укажите новую дату и время.");
      return;
    }
    await patch({ start_at: `${moveDate}T${moveTime}:00+03:00` });
  }

  return (
    <tr data-testid="appointment-row">
      <td className="admin-nowrap">
        <span className="block font-semibold text-ink">{formatTime(appointment.start_at)}</span>
        <span className="block text-xs text-muted">{formatDate(appointment.start_at)}</span>
      </td>
      <td>
        <span className="block font-semibold text-ink">{appointment.patient_name}</span>
        <span className="block text-xs text-muted">{appointment.patient_phone}</span>
        <span className="block text-xs text-muted">
          {appointment.patient_type === "child" ? "Ребёнок" : "Взрослый"} ·{" "}
          {appointment.is_first_visit ? "первичный" : "повторный"}
        </span>
      </td>
      <td>
        <span className="block text-sm">{appointment.service_name}</span>
        <span className="block text-xs text-muted">
          {formatPrice(appointment.price)} · {appointment.duration_min} мин
        </span>
      </td>
      <td>
        <StatusBadge status={appointment.status} />
      </td>
      <td>
        <div className="admin-table__actions">
          <select
            className="admin-select"
            style={{ minWidth: 140 }}
            aria-label={`Статус записи ${appointment.id}`}
            value={appointment.status}
            disabled={pending}
            onChange={(event) => patch({ status: event.target.value })}
          >
            {statusOptions.map((status) => (
              <option key={status} value={status}>
                {statusLabels[status]}
              </option>
            ))}
          </select>
          {appointment.status !== "cancelled" ? (
            <button
              type="button"
              className="admin-btn admin-btn--danger admin-btn--small"
              disabled={pending}
              onClick={() => patch({ status: "cancelled" })}
            >
              Отменить
            </button>
          ) : null}
          <button
            type="button"
            className="admin-btn admin-btn--secondary admin-btn--small"
            onClick={() => setMoveOpen((value) => !value)}
            aria-expanded={moveOpen}
          >
            Перенести
          </button>
        </div>
        {moveOpen ? (
          <form className="admin-inline mt-2" onSubmit={move}>
            <input
              type="date"
              className="admin-input"
              style={{ width: 150 }}
              aria-label="Новая дата"
              value={moveDate}
              onChange={(event) => setMoveDate(event.target.value)}
            />
            <TimeInput
              className="admin-input"
              style={{ width: 110 }}
              aria-label="Новое время"
              value={moveTime}
              onChange={setMoveTime}
            />
            <button
              type="submit"
              className="admin-btn admin-btn--primary admin-btn--small"
              disabled={pending}
            >
              Сохранить
            </button>
          </form>
        ) : null}
      </td>
    </tr>
  );
}

export function AppointmentsClient({
  initialDate,
  defaultAll = false,
}: {
  initialDate: string;
  defaultAll?: boolean;
}) {
  const [dateFrom, setDateFrom] = useState(defaultAll ? "" : initialDate);
  const [dateTo, setDateTo] = useState(defaultAll ? "" : initialDate);
  const [status, setStatus] = useState<"" | AppointmentStatus>("");
  const [notice, setNotice] = useState("");
  const [pageError, setPageError] = useState("");

  const [serviceId, setServiceId] = useState("");
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [patientEmail, setPatientEmail] = useState("");
  const [patientType, setPatientType] = useState<PatientType>("adult");
  const [birthDate, setBirthDate] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [firstVisit, setFirstVisit] = useState(true);
  const [createDate, setCreateDate] = useState(initialDate);
  const [createTime, setCreateTime] = useState("10:00");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const params = new URLSearchParams();
  if (dateFrom) params.set("date_from", dateFrom);
  if (dateTo) params.set("date_to", dateTo);
  if (status) params.set("status", status);
  const query = params.toString();
  const appointmentsPath = `/api/admin/appointments${query ? `?${query}` : ""}`;

  const appointments = useAdminData<AdminAppointment[]>(appointmentsPath);
  const services = useAdminData<AdminService[]>("/api/admin/services");

  const activeServices = (services.data ?? []).filter((service) => service.is_active);
  const effectiveServiceId = serviceId || (activeServices[0] ? String(activeServices[0].id) : "");

  async function createAppointment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError("");
    setNotice("");

    if (!effectiveServiceId) {
      setCreateError("Выберите услугу.");
      return;
    }
    if (!patientName.trim()) {
      setCreateError("Укажите ФИО пациента.");
      return;
    }
    const phone = normalizePhone(patientPhone);
    if (!/^\+7\d{10}$/.test(phone)) {
      setCreateError("Телефон должен быть в формате +7XXXXXXXXXX.");
      return;
    }
    if (patientType === "child" && (!birthDate || !guardianName.trim())) {
      setCreateError("Для ребёнка нужны дата рождения и законный представитель.");
      return;
    }
    if (!createDate || !createTime) {
      setCreateError("Укажите дату и время.");
      return;
    }

    setCreating(true);
    try {
      await adminRequest<AdminAppointment>("/api/admin/appointments", {
        method: "POST",
        body: JSON.stringify({
          service_id: Number(effectiveServiceId),
          patient_name: patientName.trim(),
          patient_phone: phone,
          patient_email: patientEmail.trim() || null,
          patient_type: patientType,
          patient_birth_date: patientType === "child" ? birthDate : null,
          guardian_name: patientType === "child" ? guardianName.trim() : null,
          is_first_visit: firstVisit,
          start_at: `${createDate}T${createTime}:00+03:00`,
        }),
      });
      setNotice("Запись создана.");
      setPatientName("");
      setPatientPhone("");
      setPatientEmail("");
      setBirthDate("");
      setGuardianName("");
      appointments.reload();
    } catch (caught) {
      setCreateError(
        caught instanceof AdminApiError ? caught.message : "Не удалось создать запись.",
      );
    } finally {
      setCreating(false);
    }
  }

  function replaceAppointment(next: AdminAppointment) {
    appointments.setData((current) =>
      current ? current.map((item) => (item.id === next.id ? next : item)) : current,
    );
  }

  return (
    <>
      <AdminPageHeader
        title="Записи"
        description="Фильтр по датам и статусу, ручная запись, перенос и отмена."
        actions={
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => {
              setDateFrom(todayInMoscow());
              setDateTo(todayInMoscow());
              setStatus("");
            }}
          >
            Сегодня
          </button>
        }
      />

      {pageError ? <p className="admin-error mb-4">{pageError}</p> : null}
      {notice ? <p className="admin-success mb-4">{notice}</p> : null}

      <AdminCard className="mb-4">
        <div className="admin-inline">
          <div className="admin-field">
            <label className="admin-label" htmlFor="appointments-from">
              С даты
            </label>
            <input
              id="appointments-from"
              type="date"
              className="admin-input"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
            />
          </div>
          <div className="admin-field">
            <label className="admin-label" htmlFor="appointments-to">
              По дату
            </label>
            <input
              id="appointments-to"
              type="date"
              className="admin-input"
              value={dateTo}
              onChange={(event) => setDateTo(event.target.value)}
            />
          </div>
          <div className="admin-field">
            <label className="admin-label" htmlFor="appointments-status">
              Статус
            </label>
            <select
              id="appointments-status"
              className="admin-select"
              value={status}
              onChange={(event) => setStatus(event.target.value as "" | AppointmentStatus)}
            >
              <option value="">Все статусы</option>
              {statusOptions.map((option) => (
                <option key={option} value={option}>
                  {statusLabels[option]}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => appointments.reload()}
          >
            Обновить
          </button>
        </div>
      </AdminCard>

      <details className="admin-details mb-4" open={false}>
        <summary>Добавить запись вручную</summary>
        <form onSubmit={createAppointment}>
          <div className="admin-form-grid">
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-service">
                Услуга
              </label>
              <select
                id="new-service"
                className="admin-select"
                value={effectiveServiceId}
                onChange={(event) => setServiceId(event.target.value)}
                required
              >
                {activeServices.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} · {formatPrice(service.price)}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-name">
                ФИО пациента
              </label>
              <input
                id="new-name"
                type="text"
                className="admin-input"
                value={patientName}
                onChange={(event) => setPatientName(event.target.value)}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-phone">
                Телефон
              </label>
              <input
                id="new-phone"
                type="tel"
                className="admin-input"
                placeholder="+7XXXXXXXXXX"
                value={patientPhone}
                onChange={(event) => setPatientPhone(event.target.value)}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-email">
                Email (необязательно)
              </label>
              <input
                id="new-email"
                type="email"
                className="admin-input"
                value={patientEmail}
                onChange={(event) => setPatientEmail(event.target.value)}
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-type">
                Пациент
              </label>
              <select
                id="new-type"
                className="admin-select"
                value={patientType}
                onChange={(event) => setPatientType(event.target.value as PatientType)}
              >
                <option value="adult">Взрослый</option>
                <option value="child">Ребёнок</option>
              </select>
            </div>
            {patientType === "child" ? (
              <>
                <div className="admin-field">
                  <label className="admin-label" htmlFor="new-birth">
                    Дата рождения
                  </label>
                  <input
                    id="new-birth"
                    type="date"
                    className="admin-input"
                    value={birthDate}
                    onChange={(event) => setBirthDate(event.target.value)}
                    required
                  />
                </div>
                <div className="admin-field">
                  <label className="admin-label" htmlFor="new-guardian">
                    Законный представитель
                  </label>
                  <input
                    id="new-guardian"
                    type="text"
                    className="admin-input"
                    value={guardianName}
                    onChange={(event) => setGuardianName(event.target.value)}
                    required
                  />
                </div>
              </>
            ) : null}
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-date">
                Дата
              </label>
              <input
                id="new-date"
                type="date"
                className="admin-input"
                value={createDate}
                onChange={(event) => setCreateDate(event.target.value)}
                required
              />
            </div>
            <div className="admin-field">
              <label className="admin-label" htmlFor="new-time">
                Время
              </label>
              <TimeInput
                id="new-time"
                className="admin-input"
                value={createTime}
                onChange={setCreateTime}
                required
              />
            </div>
            <label className="admin-checkbox mb-2">
              <input
                type="checkbox"
                checked={firstVisit}
                onChange={(event) => setFirstVisit(event.target.checked)}
              />
              Первичный приём
            </label>
          </div>

          {createError ? <p className="admin-error mt-3">{createError}</p> : null}

          <button type="submit" className="admin-btn admin-btn--primary mt-3" disabled={creating}>
            {creating ? "Создаём…" : "Создать запись"}
          </button>
        </form>
      </details>

      {appointments.error ? (
        <ErrorBlock message={appointments.error} onRetry={appointments.reload} />
      ) : appointments.loading && !appointments.data ? (
        <LoadingBlock label="Загружаем записи…" />
      ) : (appointments.data ?? []).length === 0 ? (
        <EmptyBlock>Записей за выбранный период нет.</EmptyBlock>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Время</th>
                <th>Пациент</th>
                <th>Услуга</th>
                <th>Статус</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {(appointments.data ?? []).map((appointment) => (
                <AppointmentRow
                  key={appointment.id}
                  appointment={appointment}
                  onChanged={replaceAppointment}
                  onError={setPageError}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
