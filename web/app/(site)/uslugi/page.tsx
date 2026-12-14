import type { Metadata } from "next";
import { ServicesCatalog } from "@/components/services-catalog";
import { clinic } from "@/lib/content";
import { getPublicServices } from "@/lib/public-data";

// The price list is edited in the admin panel.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Услуги и цены",
  description:
    "32 позиции прайса ЛОР-кабинета «Доктор ЛОР»: консультации, диагностика и процедуры. Цены от 14.09.2026.",
};

export default async function ServicesPage() {
  const services = await getPublicServices();

  return (
    <>
      <section className="container-page pb-14 pt-8 md:pt-10 lg:pb-20">
        <ServicesCatalog
          services={services}
          phoneHref={clinic.phones[0].href}
          phoneLabel={clinic.phones[0].label}
        />
      </section>

      <section className="container-page pb-20">
        <div className="rounded-[28px] border border-line bg-card/60 p-6 text-sm leading-relaxed text-muted sm:p-8">
          <p>
            Цены указаны в рублях и действуют с 14.09.2026. Перед визитом уточните стоимость и
            необходимость подготовки по телефону: некоторые процедуры требуют назначения врача.
          </p>
          <p className="mt-3">
            <strong className="font-semibold text-ink">Имеются противопоказания.</strong> Необходима
            консультация специалиста. Информация на странице не заменяет консультацию врача.
          </p>
        </div>
      </section>
    </>
  );
}
