"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Clock, MapPin, Phone } from "@/components/icons";
import {
  dateInTimezone,
  formatAppointmentDate,
  formatSlotTime,
  isAtLeastOneMonthOld,
  isTelegramDeepLink,
  normalizePhone,
  parseSlotsPayload,
  serviceSlugFor,
  slotReasonLabel,
  type DayOption,
  type PatientType,
  type VisitType,
} from "@/lib/booking";
import { formatPrice } from "@/lib/format";
import type { PublicService, SlotOption } from "@/lib/types";

type AppointmentResponse = {
  public_id: string;
  status: string;
  service_id: number;
  service_name: string;
  price: number;
  duration_min: number;
  doctor_name: string;
  patient_name: string;
  patient_phone: string;
  patient_email: string | null;
  patient_type: PatientType;
  patient_birth_date: string | null;
  guardian_name: string | null;
  is_first_visit: boolean;
  start_at: string;
  end_at: string;
  created_at: string;
};

type FormError = {
  kind: "conflict" | "validation" | "unavailable" | "generic" | "expired";
  message: string;
  detail?: string;
};

type PhoneContact = { label: string; href: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CONFLICT_MESSAGE =
  "Это время уже заняли. Мы обновили свободное время — выберите другой слот.";
const VALIDATION_MESSAGE =
  "Не удалось создать запись. Проверьте данные и выберите другое время.";
const UNAVAILABLE_MESSAGE = "Онлайн-запись временно недоступна";
const GENERIC_MESSAGE =
  "Не удалось отправить запись. Попробуйте ещё раз или позвоните в кабинет.";
const SESSION_EXPIRED_MESSAGE = "Сессия истекла — войдите снова";
const SLOT_CONFLICT_DETAIL_RE = /slot\b.*(not available|no longer available|already booked)/i;

function isAppointmentResponse(value: unknown): value is AppointmentResponse {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.public_id === "string" && typeof record.start_at === "string";
}

/** Gate expiry shows up as a redirect to `/gate` (opaque with `redirect: "manual"`). */
function isGateRedirect(response: Response): boolean {
  if (response.type === "opaqueredirect" || response.status === 0) {
    return true;
  }
  if (response.status >= 300 && response.status < 400) {
    return true;
  }
  return (response.headers.get("content-type") ?? "").includes("text/html");
}

function apiDetail(data: unknown): string | null {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const record = data as { detail?: unknown; error?: unknown };
  const value = typeof record.detail === "string" ? record.detail : record.error;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function appointmentDate(iso: string | null, fallback: string): string {
  if (!iso) {
    return fallback;
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? fallback : dateInTimezone(date);
}

function segmentClass(active: boolean): string {
  return `min-h-11 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition ${
    active
      ? "border-brand bg-brand text-white shadow-[0_14px_28px_-20px_rgba(0,89,95,0.8)]"
      : "border-line bg-card text-ink hover:border-brand/40 hover:text-brand"
  }`;
}

function dayClass(active: boolean): string {
  return `flex min-h-[74px] min-w-[64px] snap-start flex-col items-center justify-center rounded-2xl border px-2 py-2 transition ${
    active
      ? "border-brand bg-brand text-white"
      : "border-line bg-card text-ink hover:border-brand/40 hover:text-brand"
  }`;
}

const inputClass =
  "h-12 w-full rounded-2xl border border-line bg-bg/60 px-4 text-base text-ink outline-none transition placeholder:text-muted/70 focus:border-brand focus:bg-card";

const labelClass = "text-sm font-semibold text-ink";

function StepHeading({
  number,
  id,
  children,
}: {
  number: number;
  id: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-bold text-brand"
      >
        {number}
      </span>
      <h3 id={id} className="text-lg font-semibold text-ink">
        {children}
      </h3>
    </div>
  );
}

function SlotPicker({
  date,
  service,
  selectedSlot,
  onSelect,
  phone,
}: {
  date: string;
  service: PublicService;
  selectedSlot: string | null;
  onSelect: (slot: string | null) => void;
  phone: PhoneContact;
}) {
  const [state, setState] = useState<
    "loading" | "ready" | "empty" | "error" | "expired" | "closed"
  >("loading");
  const [allSlots, setAllSlots] = useState<SlotOption[]>([]);
  const [dayClosed, setDayClosed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const serviceId = service.id;

  useEffect(() => {
    const controller = new AbortController();

    (async () => {
      const query = new URLSearchParams({ date, service_id: String(serviceId) });

      try {
        const response = await fetch(`/api/public/slots?${query.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
          redirect: "manual",
        });
        if (controller.signal.aborted) {
          return;
        }
        if (isGateRedirect(response)) {
          setAllSlots([]);
          setDayClosed(false);
          setState("expired");
          return;
        }
        if (!response.ok) {
          throw new Error(`slots: ${response.status}`);
        }
        const data: unknown = await response.json();
        if (controller.signal.aborted) {
          return;
        }
        const parsed = parseSlotsPayload(data);
        setAllSlots(parsed.allSlots);
        setDayClosed(parsed.dayClosed);
        setState(
          parsed.dayClosed
            ? "closed"
            : parsed.allSlots.length > 0
              ? "ready"
              : "empty",
        );
      } catch {
        if (controller.signal.aborted) {
          return;
        }
        setState("error");
      }
    })();

    return () => controller.abort();
  }, [date, serviceId, attempt]);

  useEffect(() => {
    if (!selectedSlot) {
      return;
    }
    const available = allSlots.some(
      (slot) => slot.available && slot.start_at === selectedSlot,
    );
    if (state === "closed" || state === "empty" || (state === "ready" && !available)) {
      onSelect(null);
    }
  }, [allSlots, onSelect, selectedSlot, state]);

  const retry = () => {
    setState("loading");
    setAllSlots([]);
    setDayClosed(false);
    setAttempt((value) => value + 1);
  };

  if (state === "loading") {
    return (
      <p role="status" className="rounded-2xl bg-bg px-4 py-3 text-sm text-muted">
        Загружаем свободное время…
      </p>
    );
  }

  if (state === "expired") {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p>{SESSION_EXPIRED_MESSAGE}.</p>
        <Link href="/gate" className="mt-1.5 inline-block font-semibold underline">
          Войти
        </Link>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p>Не удалось загрузить расписание.</p>
        <p className="mt-1">
          Позвоните:{" "}
          <a className="font-semibold underline" href={phone.href}>
            {phone.label}
          </a>{" "}
          или{" "}
          <button type="button" onClick={retry} className="font-semibold underline">
            попробуйте ещё раз
          </button>
          .
        </p>
      </div>
    );
  }

  if (state === "closed" || dayClosed) {
    return (
      <p className="rounded-2xl border border-line bg-bg px-4 py-3 text-sm text-muted">
        Кабинет не работает в этот день
      </p>
    );
  }

  if (state === "empty") {
    return (
      <p className="rounded-2xl bg-bg px-4 py-3 text-sm text-muted">
        Нет свободного времени на этот день. Выберите другую дату или позвоните в кабинет:{" "}
        <a className="font-semibold text-brand underline" href={phone.href}>
          {phone.label}
        </a>
        .
      </p>
    );
  }

  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {allSlots.map((slot) => {
          const time = formatSlotTime(slot.start_at);
          if (!slot.available) {
            const reason = slotReasonLabel(slot.reason);
            return (
              <button
                key={slot.start_at}
                type="button"
                disabled
                aria-disabled="true"
                aria-label={`${time} — ${reason}`}
                title={reason}
                className="flex min-h-11 cursor-not-allowed items-center justify-center rounded-2xl border border-line bg-bg/50 px-2 text-sm font-semibold text-muted line-through opacity-60"
              >
                {time}
              </button>
            );
          }
          const active = selectedSlot === slot.start_at;
          return (
            <button
              key={slot.start_at}
              type="button"
              aria-pressed={active}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border px-2 text-sm font-semibold transition ${
                active
                  ? "border-brand bg-brand text-white"
                  : "border-line bg-card text-ink hover:border-brand/40 hover:text-brand"
              }`}
              onClick={() => onSelect(slot.start_at)}
            >
              {active ? <Check className="h-3.5 w-3.5" /> : null}
              {time}
            </button>
          );
        })}
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
        <Clock className="h-3.5 w-3.5 text-brand" />
        Время указано по Москве.
      </p>
    </>
  );
}

export function BookingForm({
  phone,
  address,
  days,
  todayIso,
}: {
  phone: PhoneContact;
  address: string;
  days: DayOption[];
  todayIso: string;
}) {
  const [services, setServices] = useState<PublicService[] | null>(null);
  const [servicesState, setServicesState] = useState<
    "loading" | "ready" | "error" | "expired"
  >("loading");
  const [servicesVersion, setServicesVersion] = useState(0);

  const [selectedDate, setSelectedDate] = useState<string | null>(days[1]?.iso ?? days[0]?.iso ?? null);
  const [patientType, setPatientType] = useState<PatientType>("adult");
  const [visitType, setVisitType] = useState<VisitType>("first");

  const [slotsVersion, setSlotsVersion] = useState(0);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);

  const [patientName, setPatientName] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [email, setEmail] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [pdConsent, setPdConsent] = useState(false);
  const [remindersConsent, setRemindersConsent] = useState(false);
  const [telegramConsent, setTelegramConsent] = useState(false);
  const [telegramLinkUrl, setTelegramLinkUrl] = useState<string | null>(null);
  const [telegramLoading, setTelegramLoading] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const telegramRequestRef = useRef(0);

  const [nameTouched, setNameTouched] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [guardianTouched, setGuardianTouched] = useState(false);

  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<FormError | null>(null);
  const [appointment, setAppointment] = useState<AppointmentResponse | null>(null);

  const confirmationRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();

    (async () => {
      try {
        const response = await fetch("/api/public/services", {
          signal: controller.signal,
          cache: "no-store",
          redirect: "manual",
        });
        if (controller.signal.aborted) {
          return;
        }
        if (isGateRedirect(response)) {
          setServicesState("expired");
          return;
        }
        if (!response.ok) {
          throw new Error(`services: ${response.status}`);
        }
        const data: unknown = await response.json();
        if (controller.signal.aborted) {
          return;
        }
        if (!Array.isArray(data)) {
          throw new Error("services: invalid payload");
        }
        setServices(data as PublicService[]);
        setServicesState("ready");
      } catch {
        if (controller.signal.aborted) {
          return;
        }
        setServicesState("error");
      }
    })();

    return () => controller.abort();
  }, [servicesVersion]);

  useEffect(() => {
    if (appointment) {
      confirmationRef.current?.focus();
    }
  }, [appointment]);

  const serviceSlug = serviceSlugFor(patientType, visitType);
  const selectedService = services?.find((service) => service.slug === serviceSlug) ?? null;
  const selectedDay = days.find((day) => day.iso === selectedDate) ?? null;

  const normalizedPhone = normalizePhone(phoneInput);
  const trimmedName = patientName.trim();
  const trimmedEmail = email.trim();
  const trimmedGuardian = guardianName.trim();
  const isChild = patientType === "child";

  const nameValid = trimmedName.length >= 2;
  const emailValid = trimmedEmail === "" || EMAIL_RE.test(trimmedEmail);
  // The API validates the child's age at the appointment day, so use the
  // selected slot's clinic-local date and fall back to today before a slot is
  // chosen.
  const ageReferenceDate = appointmentDate(selectedSlot, todayIso);
  const birthDateValid =
    !isChild || (birthDate !== "" && isAtLeastOneMonthOld(birthDate, ageReferenceDate));
  const guardianValid = !isChild || trimmedGuardian.length >= 2;
  const phoneValid = normalizedPhone !== null;

  const canSubmit = Boolean(
    selectedService &&
      selectedDate &&
      selectedSlot &&
      nameValid &&
      phoneValid &&
      emailValid &&
      birthDateValid &&
      guardianValid &&
      pdConsent &&
      !pending,
  );

  const birthDateError =
    isChild && birthDate !== "" && !isAtLeastOneMonthOld(birthDate, ageReferenceDate);

  const handlePatientType = (next: PatientType) => {
    if (next === patientType) {
      return;
    }
    setPatientType(next);
    setPatientName("");
    setBirthDate("");
    setGuardianName("");
    setNameTouched(false);
    setGuardianTouched(false);
    setSelectedSlot(null);
  };

  const handleVisitType = (next: VisitType) => {
    if (next === visitType) {
      return;
    }
    setVisitType(next);
    setSelectedSlot(null);
  };

  const handleDate = (iso: string) => {
    setSelectedDate(iso);
    setSelectedSlot(null);
  };

  const refreshSlots = () => {
    setSelectedSlot(null);
    setSlotsVersion((value) => value + 1);
  };

  const retryServices = () => {
    setServicesState("loading");
    setServicesVersion((value) => value + 1);
  };

  const resetTelegramLink = () => {
    telegramRequestRef.current += 1;
    setTelegramLinkUrl(null);
    setTelegramLoading(false);
    setTelegramError(null);
  };

  const handlePhoneChange = (value: string) => {
    setPhoneInput(value);
    resetTelegramLink();
  };

  const handleTelegramConsentChange = (checked: boolean) => {
    setTelegramConsent(checked);
    if (!checked) {
      resetTelegramLink();
    }
  };

  const resetForm = () => {
    setAppointment(null);
    setFormError(null);
    setPatientType("adult");
    setVisitType("first");
    setPatientName("");
    setPhoneInput("");
    setEmail("");
    setBirthDate("");
    setGuardianName("");
    setPdConsent(false);
    setRemindersConsent(false);
    setTelegramConsent(false);
    resetTelegramLink();
    setSelectedSlot(null);
    setSelectedDate(days[1]?.iso ?? days[0]?.iso ?? null);
    setNameTouched(false);
    setPhoneTouched(false);
    setEmailTouched(false);
    setGuardianTouched(false);
    setSlotsVersion((value) => value + 1);
    window.scrollTo(0, 0);
  };

  async function handleTelegramLink() {
    if (!normalizedPhone || !telegramConsent || telegramLoading) {
      return;
    }
    const requestId = telegramRequestRef.current + 1;
    telegramRequestRef.current = requestId;
    setTelegramLoading(true);
    setTelegramError(null);
    setTelegramLinkUrl(null);

    try {
      const response = await fetch("/api/public/telegram/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalizedPhone, consent: true }),
        cache: "no-store",
        redirect: "manual",
      });
      if (requestId !== telegramRequestRef.current) {
        return;
      }
      if (isGateRedirect(response)) {
        setTelegramError("Сессия истекла — войдите снова, чтобы подключить Telegram.");
        return;
      }
      if (!response.ok) {
        throw new Error(`telegram link: ${response.status}`);
      }
      const data: unknown = await response.json();
      if (requestId !== telegramRequestRef.current) {
        return;
      }
      const deepLink =
        typeof data === "object" && data !== null
          ? (data as { deep_link?: unknown }).deep_link
          : null;
      if (!isTelegramDeepLink(deepLink)) {
        throw new Error("telegram link: invalid payload");
      }
      setTelegramLinkUrl(deepLink);
    } catch {
      if (requestId === telegramRequestRef.current) {
        setTelegramError(
          "Не удалось подключить Telegram. Попробуйте ещё раз или отправьте запись без него.",
        );
      }
    } finally {
      if (requestId === telegramRequestRef.current) {
        setTelegramLoading(false);
      }
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !selectedService || !selectedSlot) {
      return;
    }

    setPending(true);
    setFormError(null);

    const payload = {
      service_id: selectedService.id,
      patient_name: trimmedName,
      patient_phone: normalizedPhone,
      ...(trimmedEmail ? { patient_email: trimmedEmail } : {}),
      patient_type: patientType,
      ...(isChild ? { patient_birth_date: birthDate, guardian_name: trimmedGuardian } : {}),
      is_first_visit: visitType === "first",
      start_at: selectedSlot,
      consents: { pd: true, reminders: remindersConsent, telegram: telegramConsent },
    };

    try {
      const response = await fetch("/api/public/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "manual",
      });

      if (isGateRedirect(response)) {
        setFormError({ kind: "expired", message: SESSION_EXPIRED_MESSAGE });
        return;
      }

      const data: unknown = await response.json().catch(() => null);

      if (response.status === 201 && isAppointmentResponse(data)) {
        setAppointment(data);
        return;
      }

      if (response.status === 409) {
        setFormError({ kind: "conflict", message: CONFLICT_MESSAGE });
        refreshSlots();
        return;
      }

      if (response.status === 422) {
        const detail = apiDetail(data);
        const slotConflict = detail !== null && SLOT_CONFLICT_DETAIL_RE.test(detail);
        setFormError(
          slotConflict
            ? { kind: "conflict", message: CONFLICT_MESSAGE }
            : {
                kind: "validation",
                message: VALIDATION_MESSAGE,
                ...(detail ? { detail } : {}),
              },
        );
        refreshSlots();
        return;
      }

      if (response.status === 503) {
        setFormError({ kind: "unavailable", message: UNAVAILABLE_MESSAGE });
        return;
      }

      setFormError({ kind: "generic", message: GENERIC_MESSAGE });
    } catch {
      setFormError({ kind: "unavailable", message: UNAVAILABLE_MESSAGE });
    } finally {
      setPending(false);
    }
  }

  if (servicesState === "loading") {
    return (
      <div className="card p-6 sm:p-8" role="status">
        <p className="text-sm font-medium text-muted">Загружаем форму записи…</p>
      </div>
    );
  }

  if (servicesState === "expired") {
    return (
      <div className="card p-6 sm:p-8" data-testid="booking-session-expired">
        <h2 className="text-2xl text-ink">Сессия истекла</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">{SESSION_EXPIRED_MESSAGE}.</p>
        <Link href="/gate" className="btn btn-primary btn-sm mt-5">
          Войти
        </Link>
      </div>
    );
  }

  if (servicesState === "error") {
    return (
      <div className="card p-6 sm:p-8">
        <h2 className="text-2xl text-ink">Онлайн-запись временно недоступна</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Позвоните в кабинет — администратор подберёт удобное время и ответит на вопросы.
        </p>
        <div className="mt-5 flex flex-wrap gap-2.5">
          <a href={phone.href} className="btn btn-primary btn-sm">
            <Phone className="h-4 w-4" />
            {phone.label}
          </a>
          <button type="button" onClick={retryServices} className="btn btn-ghost btn-sm">
            Попробовать снова
          </button>
        </div>
      </div>
    );
  }

  if (appointment) {
    return (
      <div className="card overflow-hidden" data-testid="booking-confirmation">
        <div className="panel-brand p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/75">
            Запись создана
          </p>
          <h2
            ref={confirmationRef}
            tabIndex={-1}
            className="mt-3 text-3xl leading-[1.05] text-white outline-none sm:text-4xl"
          >
            Вы записаны
          </h2>
          <p className="mt-4 text-lg font-medium text-white">
            {formatAppointmentDate(appointment.start_at)}, {formatSlotTime(appointment.start_at)}
          </p>
        </div>

        <div className="p-6 sm:p-8">
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                Услуга
              </dt>
              <dd className="mt-1 text-sm font-medium leading-snug text-ink">
                {appointment.service_name}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                Стоимость
              </dt>
              <dd className="mt-1 text-sm font-semibold text-ink">
                {formatPrice(appointment.price)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                Адрес
              </dt>
              <dd className="mt-1 flex items-start gap-2 text-sm leading-snug text-ink">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                {address}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                Номер записи
              </dt>
              <dd className="mt-1 break-all text-sm font-medium text-ink">
                <code>{appointment.public_id}</code>
              </dd>
            </div>
          </dl>

          <p className="mt-5 rounded-2xl border border-line bg-bg/60 p-4 text-sm leading-relaxed text-muted">
            Приходите за 5–10 минут до приёма. Если планы изменятся, позвоните в кабинет —
            администратор поможет перенести запись.
          </p>

          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link href="/" className="btn btn-primary btn-sm">
              На главную
              <ArrowRight className="h-4 w-4" />
            </Link>
            <button type="button" onClick={resetForm} className="btn btn-ghost btn-sm">
              Записаться ещё
            </button>
            <a href={phone.href} className="btn btn-ghost btn-sm">
              <Phone className="h-4 w-4" />
              Позвонить: {phone.label}
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form className="card min-w-0 p-6 sm:p-8" onSubmit={handleSubmit} noValidate>
      <h2 className="text-2xl text-ink">Параметры записи</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Выберите приём, дату и время, затем оставьте контакты. Свободные слоты показываются по
        московскому времени.
      </p>

      <section aria-labelledby="booking-patient-heading" className="mt-7">
        <StepHeading number={1} id="booking-patient-heading">
          Кто пациент
        </StepHeading>
        <div
          role="group"
          aria-labelledby="booking-patient-heading"
          className="mt-3 grid grid-cols-2 gap-2"
        >
          <button
            type="button"
            aria-pressed={patientType === "adult"}
            className={segmentClass(patientType === "adult")}
            onClick={() => handlePatientType("adult")}
          >
            Взрослый
          </button>
          <button
            type="button"
            aria-pressed={patientType === "child"}
            className={segmentClass(patientType === "child")}
            onClick={() => handlePatientType("child")}
          >
            Ребёнок
          </button>
        </div>
        {isChild ? (
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Онлайн-запись для детей — с 1 месяца. Понадобятся дата рождения и ФИО законного
            представителя.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="booking-visit-heading" className="mt-7">
        <StepHeading number={2} id="booking-visit-heading">
          Тип приёма
        </StepHeading>
        <div
          role="group"
          aria-labelledby="booking-visit-heading"
          className="mt-3 grid grid-cols-2 gap-2"
        >
          <button
            type="button"
            aria-pressed={visitType === "first"}
            className={segmentClass(visitType === "first")}
            onClick={() => handleVisitType("first")}
          >
            Первичный
          </button>
          <button
            type="button"
            aria-pressed={visitType === "repeat"}
            className={segmentClass(visitType === "repeat")}
            onClick={() => handleVisitType("repeat")}
          >
            Повторный
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Первичный — если вы впервые обращаетесь по этому вопросу. Повторный — контрольный приём
          после лечения.
        </p>
      </section>

      <section aria-labelledby="booking-date-heading" className="mt-7">
        <StepHeading number={3} id="booking-date-heading">
          Дата
        </StepHeading>
        <div className="mt-3 -mx-1 flex w-full min-w-0 snap-x gap-2 overflow-x-auto px-1 pb-2">
          {days.map((day) => (
            <button
              key={day.iso}
              type="button"
              aria-label={`${day.weekdayShort} ${day.day} ${day.monthShort} — ${day.ariaLabel}`}
              aria-pressed={selectedDate === day.iso}
              data-day={day.iso}
              data-weekday={day.weekday}
              className={dayClass(selectedDate === day.iso)}
              onClick={() => handleDate(day.iso)}
            >
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] opacity-75">
                {day.weekdayShort}
              </span>{" "}
              <span className="text-lg font-semibold leading-tight">{day.day}</span>{" "}
              <span className="text-[11px] leading-tight opacity-75">{day.monthShort}</span>
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Воскресенье — выходной. Доступны ближайшие 30 дней.
        </p>
      </section>

      <section aria-labelledby="booking-time-heading" className="mt-7">
        <StepHeading number={4} id="booking-time-heading">
          Время
        </StepHeading>
        <div className="mt-3">
          {!selectedService ? (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Для этого приёма онлайн-запись недоступна. Позвоните в кабинет:{" "}
              <a className="font-semibold underline" href={phone.href}>
                {phone.label}
              </a>
              .
            </p>
          ) : selectedDate ? (
            <SlotPicker
              key={`${selectedDate}-${selectedService.id}-${slotsVersion}`}
              date={selectedDate}
              service={selectedService}
              selectedSlot={selectedSlot}
              onSelect={setSelectedSlot}
              phone={phone}
            />
          ) : null}
        </div>
      </section>

      <section aria-labelledby="booking-details-heading" className="mt-7">
        <StepHeading number={5} id="booking-details-heading">
          Данные
        </StepHeading>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div className={isChild ? "sm:col-span-2" : ""}>
            <label htmlFor="booking-name" className={labelClass}>
              {isChild ? "ФИО ребёнка" : "ФИО пациента"}
            </label>
            <input
              id="booking-name"
              type="text"
              autoComplete={isChild ? "off" : "name"}
              enterKeyHint="next"
              required
              maxLength={200}
              value={patientName}
              aria-invalid={nameTouched && !nameValid}
              aria-describedby={
                nameTouched && !nameValid ? "booking-name-error" : undefined
              }
              onChange={(event) => setPatientName(event.target.value)}
              onBlur={() => setNameTouched(true)}
              className={`mt-1.5 ${inputClass}`}
              placeholder="Фамилия Имя Отчество"
            />
            {nameTouched && !nameValid ? (
              <p
                id="booking-name-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-red-700"
              >
                Укажите ФИО.
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor="booking-phone" className={labelClass}>
              Телефон
            </label>
            <input
              id="booking-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              enterKeyHint="next"
              required
              value={phoneInput}
              aria-invalid={phoneTouched && phoneInput.trim() !== "" && !phoneValid}
              aria-describedby="booking-phone-hint"
              onChange={(event) => handlePhoneChange(event.target.value)}
              onBlur={() => setPhoneTouched(true)}
              className={`mt-1.5 ${inputClass}`}
              placeholder="+7 900 000-00-00"
            />
            <p
              id="booking-phone-hint"
              aria-live="polite"
              className="mt-1.5 text-xs text-muted"
            >
              {phoneTouched && phoneInput.trim() !== "" && !phoneValid
                ? "Телефон в формате +7XXXXXXXXXX."
                : "Например: +7 900 000-00-00."}
            </p>
          </div>

          <div>
            <label htmlFor="booking-email" className={labelClass}>
              Email <span className="font-normal text-muted">(необязательно)</span>
            </label>
            <input
              id="booking-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              enterKeyHint="next"
              maxLength={254}
              value={email}
              aria-invalid={emailTouched && !emailValid}
              aria-describedby={
                emailTouched && !emailValid ? "booking-email-error" : undefined
              }
              onChange={(event) => setEmail(event.target.value)}
              onBlur={() => setEmailTouched(true)}
              className={`mt-1.5 ${inputClass}`}
              placeholder="pochta@example.ru"
            />
            {emailTouched && !emailValid ? (
              <p
                id="booking-email-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-red-700"
              >
                Проверьте адрес электронной почты.
              </p>
            ) : null}
          </div>

          {isChild ? (
            <>
              <div>
                <label htmlFor="booking-birth-date" className={labelClass}>
                  Дата рождения ребёнка
                </label>
                <input
                  id="booking-birth-date"
                  type="date"
                  required
                  min="1900-01-01"
                  max={todayIso}
                  value={birthDate}
                  aria-invalid={birthDateError}
                  aria-describedby={
                    birthDateError ? "booking-birth-date-error" : undefined
                  }
                  onChange={(event) => setBirthDate(event.target.value)}
                  className={`mt-1.5 ${inputClass}`}
                />
                {birthDateError ? (
                  <p
                    id="booking-birth-date-error"
                    role="alert"
                    className="mt-1.5 text-xs font-medium text-red-700"
                  >
                    Онлайн-запись для детей — с 1 месяца. Проверьте дату рождения.
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor="booking-guardian" className={labelClass}>
                  ФИО законного представителя
                </label>
                <input
                  id="booking-guardian"
                  type="text"
                  autoComplete="off"
                  enterKeyHint="next"
                  required
                  maxLength={200}
                  value={guardianName}
                  aria-invalid={guardianTouched && !guardianValid}
                  aria-describedby={
                    guardianTouched && !guardianValid
                      ? "booking-guardian-error"
                      : undefined
                  }
                  onChange={(event) => setGuardianName(event.target.value)}
                  onBlur={() => setGuardianTouched(true)}
                  className={`mt-1.5 ${inputClass}`}
                  placeholder="Фамилия Имя Отчество"
                />
                {guardianTouched && !guardianValid ? (
                  <p
                    id="booking-guardian-error"
                    role="alert"
                    className="mt-1.5 text-xs font-medium text-red-700"
                  >
                    Укажите ФИО законного представителя.
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
        </div>

        <div className="mt-4 rounded-2xl border border-line bg-bg/50 p-4">
          <p className="text-sm font-semibold text-ink">
            Уведомления в Telegram{" "}
            <span className="font-normal text-muted">(необязательно)</span>
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Подтверждение записи и напоминания придут в Telegram, если открыть бота и
            нажать Start. Запись можно отправить и без Telegram.
          </p>
          <label
            htmlFor="booking-consent-telegram"
            className="mt-3 flex items-start gap-3"
          >
            <input
              id="booking-consent-telegram"
              type="checkbox"
              checked={telegramConsent}
              onChange={(event) => handleTelegramConsentChange(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-line accent-[var(--brand)]"
            />
            <span className="text-sm leading-relaxed text-ink">
              Согласен получать подтверждение и напоминания о записи в Telegram
            </span>
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!phoneValid || !telegramConsent || telegramLoading}
              onClick={handleTelegramLink}
            >
              {telegramLoading ? "Подключаем…" : "Подключить Telegram"}
            </button>
            {telegramConsent && telegramLinkUrl ? (
              <a
                href={telegramLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                Открыть бота и нажать Start
              </a>
            ) : null}
          </div>
          {telegramConsent && !phoneValid ? (
            <p className="mt-1.5 text-xs text-muted">
              Укажите корректный телефон, чтобы подключить Telegram.
            </p>
          ) : null}
          {telegramConsent && telegramLinkUrl ? (
            <p className="mt-1.5 text-xs text-muted">
              Ссылка действует 30 минут. Откройте бота и нажмите Start.
            </p>
          ) : null}
          {telegramError ? (
            <p role="alert" className="mt-1.5 text-xs font-medium text-red-700">
              {telegramError}
            </p>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="booking-consent-heading" className="mt-7">
        <StepHeading number={6} id="booking-consent-heading">
          Согласия
        </StepHeading>
        <div className="mt-3 grid gap-3">
          <div className="rounded-2xl border border-line bg-bg/50 p-4">
            <label htmlFor="booking-consent-pd" className="flex items-start gap-3">
              <input
                id="booking-consent-pd"
                type="checkbox"
                required
                checked={pdConsent}
                onChange={(event) => setPdConsent(event.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 rounded border-line accent-[var(--brand)]"
              />
              <span className="text-sm leading-relaxed text-ink">
                Даю согласие на обработку персональных данных
              </span>
            </label>
            <p className="mt-2 pl-8 text-xs leading-relaxed text-muted">
              Условия — в{" "}
              <Link href="/informaciya/politika" className="font-medium text-brand underline">
                политике обработки данных
              </Link>{" "}
              и{" "}
              <Link href="/informaciya/soglasie" className="font-medium text-brand underline">
                согласии
              </Link>
              .
            </p>
          </div>

          <label
            htmlFor="booking-consent-reminders"
            className="flex items-start gap-3 rounded-2xl border border-line bg-card p-4"
          >
            <input
              id="booking-consent-reminders"
              type="checkbox"
              checked={remindersConsent}
              onChange={(event) => setRemindersConsent(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-line accent-[var(--brand)]"
            />
            <span className="text-sm leading-relaxed text-ink">
              Напоминать о приёме по телефону или email{" "}
              <span className="font-normal text-muted">(необязательно)</span>
            </span>
          </label>
        </div>
      </section>

      <div className="mt-6 rounded-2xl border border-line bg-bg/60 p-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Приём</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {isChild ? "Ребёнок" : "Взрослый"} ·{" "}
              {visitType === "first" ? "первичный" : "повторный"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
              Стоимость
            </dt>
            <dd className="mt-0.5 font-semibold text-ink">
              {selectedService ? formatPrice(selectedService.price) : "—"}
              {selectedService ? (
                <span className="ml-1 font-normal text-muted">
                  · {selectedService.duration_min} мин
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Дата</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {selectedDay ? `${selectedDay.day} ${selectedDay.monthGenitive}` : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Время</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {selectedSlot ? formatSlotTime(selectedSlot) : "—"}
            </dd>
          </div>
        </dl>
      </div>

      {formError ? (
        <div
          role="alert"
          aria-live="assertive"
          className={`mt-5 rounded-2xl px-4 py-3 text-sm leading-relaxed ${
            formError.kind === "conflict" || formError.kind === "expired"
              ? "border border-amber-200 bg-amber-50 text-amber-900"
              : "border border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <p className="font-medium">{formError.message}</p>
          {formError.detail ? <p className="mt-1.5">{formError.detail}</p> : null}
          {formError.kind === "expired" ? (
            <p className="mt-1.5">
              <Link href="/gate" className="font-semibold underline">
                Войти
              </Link>
            </p>
          ) : null}
          {formError.kind === "unavailable" || formError.kind === "generic" ? (
            <p className="mt-1.5">
              Позвоните:{" "}
              <a className="font-semibold underline" href={phone.href}>
                {phone.label}
              </a>
              .
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-6">
        <button type="submit" className="btn btn-primary w-full sm:w-auto" disabled={!canSubmit}>
          {pending ? "Отправляем…" : "Записаться на приём"}
          {pending ? null : <ArrowRight className="h-4 w-4" />}
        </button>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Не получается записаться онлайн? Позвоните:{" "}
          <a className="font-semibold text-brand underline" href={phone.href}>
            {phone.label}
          </a>
          .
        </p>
      </div>
    </form>
  );
}
