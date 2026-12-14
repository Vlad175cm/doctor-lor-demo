export type ServiceCategory = "consultations" | "diagnostics" | "procedures";

export const categoryLabels: Record<ServiceCategory, string> = {
  consultations: "Консультации",
  diagnostics: "Диагностика",
  procedures: "Процедуры",
};

const priceFormatter = new Intl.NumberFormat("ru-RU");

export function formatPrice(price: number): string {
  return `${priceFormatter.format(price)} ₽`;
}

export function positionsLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;

  if (mod10 === 1 && mod100 !== 11) {
    return `${count} позиция`;
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} позиции`;
  }
  return `${count} позиций`;
}
