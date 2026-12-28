export const KRISHA_PAGE_SIZE = 20;

export const KRISHA_CATALOGUE_ACTIVE = {
  saved: true,
  inactive: false,
} as const;

export type KrishaCatalogueStatus = keyof typeof KRISHA_CATALOGUE_ACTIVE;

export const KRISHA_CATALOGUE_LABELS: Record<KrishaCatalogueStatus, string> = {
  saved: "Сохранённые",
  inactive: "Архив",
};

export function isKrishaCatalogueStatus(value: unknown): value is KrishaCatalogueStatus {
  return typeof value === "string" && Object.hasOwn(KRISHA_CATALOGUE_ACTIVE, value);
}

export function krishaCatalogueStatus(active: unknown): KrishaCatalogueStatus | undefined {
  if (active === true) return "saved";
  if (active === false) return "inactive";
}
