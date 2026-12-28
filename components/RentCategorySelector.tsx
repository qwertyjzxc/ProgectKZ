"use client";

import { CategoryTile } from "@/components/ui/category-tile";
import { useDraftMemory } from "@/lib/list-memory";
import { useProfile } from "@/lib/profile-context";
import { clientTypes, listParams, prefetchList } from "@/lib/client-list-request";
import { Home, Building2, Building, type LucideIcon } from "lucide-react";

export type RentCategory = "houses" | "premises" | "apartments";

export const RENT_CATEGORY_LABELS: Record<RentCategory, string> = {
  houses: "Земельные участки",
  premises: "Коммерческая недвижимость",
  apartments: "Квартиры",
};

export function getRentCategoryLabel(id: RentCategory, category: "arenda" | "prodaja" = "arenda"): string {
  return id === "houses" && category === "arenda" ? "Дома" : RENT_CATEGORY_LABELS[id];
}

export const RENT_CATEGORIES: { id: RentCategory; label: string; subtitle: string; icon: LucideIcon }[] = [
  { id: "apartments", label: "Квартиры", subtitle: "Квартиры и апартаменты", icon: Building },
  { id: "premises", label: "Коммерческая недвижимость", subtitle: "Офисы, помещения, здания, склады", icon: Building2 },
  { id: "houses", label: "Земельные участки", subtitle: "Земельные участки", icon: Home },
];

export default function RentCategorySelector({
  onSelect,
  category = "arenda",
}: {
  onSelect: (category: RentCategory) => void;
  category?: "arenda" | "prodaja";
}) {
  const memory = useDraftMemory();
  const { currentProfile } = useProfile();
  const warm = (id: RentCategory) => {
    if (!currentProfile) return;
    const scope = [category, currentProfile.id, currentProfile.role].join(":");
    const lastUrl = memory.get("intent:" + scope + ":" + id);
    if (lastUrl === null) return;
    const params = listParams(clientTypes[id], "created", 0, "");
    const url = typeof lastUrl === "string" ? lastUrl : "/api/clients/" + category + "?" + params;
    prefetchList(memory, scope, url);
  };
  const heading = category === "prodaja" ? "Клиенты · Покупка" : "Клиенты · Аренда";
  const subtitle = category === "prodaja" ? "Выберите тип недвижимости для покупки" : "Выберите категорию недвижимости";

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{heading}</h1>
        <p className="text-sm text-gray-500 mt-1">{subtitle}</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {RENT_CATEGORIES.map(({ id, subtitle, icon: Icon }) => {
          const displayLabel = getRentCategoryLabel(id, category);
          return (
            <CategoryTile
              key={id}
              icon={Icon}
              label={displayLabel}
              subtitle={id === "houses" && category === "arenda" ? "Частные дома, коттеджи, таунхаусы" : subtitle}
              onClick={() => onSelect(id)}
              onIntent={() => warm(id)}
            />
          );
        })}
      </div>
    </div>
  );
}
