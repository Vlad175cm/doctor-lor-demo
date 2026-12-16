export type AdminRole = "owner" | "admin";

export type AdminUser = {
  id: number;
  username: string;
  role: AdminRole;
  is_active: boolean;
};

export type DashboardData = {
  today: number;
  week: number;
  upcoming: number;
  cancelled: number;
  by_status: Record<string, number>;
};

export type AppointmentStatus = "confirmed" | "cancelled" | "completed" | "no_show";

export type PatientType = "adult" | "child";

export type AdminAppointment = {
  id: number;
  public_id: string;
  service_id: number;
  service_name: string;
  patient_name: string;
  patient_phone: string;
  patient_email: string | null;
  patient_type: PatientType;
  patient_birth_date: string | null;
  guardian_name: string | null;
  is_first_visit: boolean;
  status: AppointmentStatus;
  source: string;
  start_at: string;
  end_at: string;
  price: number;
  duration_min: number;
  created_at: string;
  updated_at: string;
};

export type ScheduleTemplate = {
  id: number;
  weekday: number;
  start_time: string;
  end_time: string;
  lunch_start: string | null;
  lunch_end: string | null;
  is_active: boolean;
};

export type ScheduleException = {
  id: number;
  date: string;
  start_time: string | null;
  end_time: string | null;
  is_closed: boolean;
  reason: string | null;
};

export type AdminService = {
  id: number;
  category_id: number;
  category_name: string;
  slug: string;
  code: string;
  name: string;
  price: number;
  duration_min: number;
  is_bookable_online: boolean;
  is_active: boolean;
  seed_managed: boolean;
  sort_order: number;
};

export type ContentEntry = {
  key: string;
  value: Record<string, unknown>;
  updated_at: string;
};

export type NotificationChannel = "sms" | "email" | "max" | "telegram";
export type NotificationKind =
  | "confirmation"
  | "reminder_24h"
  | "reminder_1h"
  | "admin_new_booking";
export type NotificationStatus =
  | "planned"
  | "sending"
  | "sent"
  | "failed"
  | "mock_planned"
  | "mock_sent"
  | "skipped";

export type AdminNotification = {
  id: number;
  appointment_public_id: string;
  appointment_date: string;
  channel: NotificationChannel;
  kind: NotificationKind;
  status: NotificationStatus;
  scheduled_at: string | null;
  payload_preview: string | null;
  created_at: string;
  sent_at: string | null;
  failed_at: string | null;
  attempts: number;
  provider_message_id: string | null;
  error: string | null;
};

export type AuditEntry = {
  id: number;
  admin_id: number | null;
  admin_username: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
};
