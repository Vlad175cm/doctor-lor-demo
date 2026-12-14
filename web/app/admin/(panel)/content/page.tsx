import type { Metadata } from "next";
import { ContentClient } from "@/app/admin/(panel)/content-client";

export const metadata: Metadata = { title: "Контент" };

export default function AdminContentPage() {
  return <ContentClient />;
}
