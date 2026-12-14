export class AdminApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Secret base path of the panel, set by AdminShell from the server layout prop.
 * It is needed only for client-side returns to the login screen.
 */
let adminBasePath = "";

export function setAdminBasePath(basePath: string): void {
  adminBasePath = basePath;
}

function adminLoginPath(): string {
  return adminBasePath ? `${adminBasePath}/login` : "/";
}

const DETAIL_MESSAGES: Record<string, string> = {
  "Invalid username or password": "Неверный логин или пароль.",
  "Too many login attempts, try again later": "Слишком много попыток. Попробуйте позже.",
  "Slot is already booked": "Это время уже занято другой записью.",
  "Slot is not available": "Это время недоступно. Выберите другое.",
  "Appointment not found": "Запись не найдена.",
  "Service not found": "Услуга не найдена.",
  "Service with this slug already exists": "Услуга с таким адресом уже существует.",
  "Username is already taken": "Такой логин уже занят.",
  "User not found": "Пользователь не найден.",
  "Cannot deactivate yourself": "Нельзя деактивировать собственную учётную запись.",
  "Cannot delete yourself": "Нельзя удалить собственную учётную запись.",
  "Cannot demote or deactivate the last active owner":
    "Нельзя понизить или деактивировать последнего активного владельца.",
  "Cannot delete the last active owner":
    "Нельзя удалить последнего активного владельца.",
  "Owner role required": "Действие доступно только владельцу.",
  "Schedule exception for this date already exists": "Исключение на эту дату уже есть.",
  "Content not found": "Контент не найден.",
  "Child must be at least 1 month old at the appointment date":
    "Ребёнок должен быть не младше 1 месяца на дату приёма.",
  "patient_birth_date is required for a child": "Укажите дату рождения ребёнка.",
  "guardian_name is required for a child": "Укажите законного представителя.",
  "Cancelled appointment cannot be moved": "Отменённую запись нельзя перенести.",
  "date_from must not be after date_to":
    "Дата начала не может быть позже даты окончания.",
  "Selected service does not match patient type":
    "Услуга не соответствует типу пациента.",
  "Selected service does not match visit type":
    "Услуга не соответствует типу приёма (первичный или повторный).",
  "Schedule exception not found": "Исключение не найдено.",
  "Seed-managed service cannot be deleted; deactivate it instead":
    "Seed-услугу нельзя удалить — деактивируйте её.",
  "Service has appointments; deactivate it instead":
    "У услуги есть записи — деактивируйте её вместо удаления.",
  "At least one day is required": "Добавьте хотя бы один рабочий день.",
};

function messageFromPayload(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object") {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim()) {
    return record.error;
  }

  const detail = record.detail;
  if (typeof detail === "string" && detail.trim()) {
    return DETAIL_MESSAGES[detail] ?? detail;
  }

  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0];
    if (first !== null && typeof first === "object") {
      const msg = (first as Record<string, unknown>).msg;
      if (typeof msg === "string" && msg.trim()) {
        return `Проверьте поля: ${msg}`;
      }
    }
    return "Проверьте заполнение полей.";
  }

  return null;
}

/**
 * Browser-side request helper for the admin proxy. The proxy attaches the
 * internal token and the HttpOnly JWT; the browser never sees either secret.
 */
export async function adminRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, cache: "no-store" });
  } catch {
    throw new AdminApiError(0, "Не удалось связаться с сервером. Проверьте подключение.");
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    // Session expired or revoked: the whole panel returns to the login screen.
    if (response.status === 401 && typeof window !== "undefined" && !path.endsWith("/me")) {
      window.location.replace(adminLoginPath());
    }
    throw new AdminApiError(
      response.status,
      messageFromPayload(payload) ?? `Не удалось выполнить запрос (${response.status}).`,
      payload,
    );
  }

  return payload as T;
}
