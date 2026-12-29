import { normalizeContractStatus } from "@/lib/contract-status";
import { todayRuAlmaty, toISODate } from "@/lib/format";

export const PAYMENT_OPTIONS = ["Наличные", "Перевод", "Ипотека", "Обмен", "Рассрочка"];

export const RENT_PAYMENT_OPTIONS = ["Наличные", "Перевод", "Перечисление"];

export function isCommercial(type: string) {
  return type === "Помещение" || type === "Помещения";
}

export function isApartmentRental(category: string | undefined, type: string) {
  return category !== "prodaja" && (type === "Квартира" || type === "Квартиры");
}

export function contractTypeOptions(category: string | undefined, type: string) {
  if (category !== "prodaja") return ["Подбор", "Аренда", "Иное"];
  return type === "Квартира" || type === "Квартиры" ? ["Покупка", "Подбор"] : ["Подбор", "Покупка", "Иное"];
}

export function clientContractStatus(status?: string, until?: string) {
  if (status !== "Истёк" && status !== "Истек") return normalizeContractStatus(status);
  const end = toISODate(until);
  return end && end >= toISODate(todayRuAlmaty()) ? "Подписан" : "";
}
