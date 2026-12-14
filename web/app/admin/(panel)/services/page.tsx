import type { Metadata } from "next";
import { ServicesClient } from "@/app/admin/(panel)/services-client";

export const metadata: Metadata = { title: "Услуги" };

export default function AdminServicesPage() {
  return <ServicesClient />;
}
