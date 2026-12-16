import type { ServiceCategory } from "@/lib/format";

export type ServicePrice = {
  label?: string;
  price: number;
};

export type Service = {
  slug: string;
  code: string;
  name: string;
  category: ServiceCategory;
  summary: string;
  prices: ServicePrice[];
  durationMin?: number;
  bookableOnline?: boolean;
};

/** Shape returned by `GET /api/public/services`. */
export type PublicService = {
  id: number;
  slug: string;
  code: string;
  name: string;
  price: number;
  duration_min: number;
  is_bookable_online: boolean;
  category: { slug: string; name: string };
  sort_order: number;
};

/** One start in the public slot grid (`GET /api/public/slots`). */
export type SlotOption = {
  start_at: string;
  available: boolean;
  reason: string | null;
};

/** Shape returned by `GET /api/public/slots`. */
export type SlotList = {
  slots: string[];
  all_slots?: SlotOption[];
  day_closed?: boolean;
};

/** Response of `POST /api/public/telegram/link`. */
export type TelegramLinkResponse = {
  deep_link: string;
  expires_at: string;
};
