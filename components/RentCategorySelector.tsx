"use client";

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
  const heading = category === "prodaja" ? "Клиенты · Покупка" : "Клиенты · Аренда";
  const subtitle = category === "prodaja" ? "Выберите тип недвижимости для покупки" : "Выберите категорию недвижимости";

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{heading}</h1>
        <p className="text-sm text-gray-500 mt-1">{subtitle}</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {RENT_CATEGORIES.map(({ id, label, subtitle, icon: Icon }) => {
          const displayLabel = getRentCategoryLabel(id, category);
          return (
            <button
              key={id}
              onClick={() => onSelect(id)}
              className="group flex items-center gap-4 text-left p-5 rounded-2xl bg-white border border-gray-200 shadow-sm hover:shadow-lg hover:-translate-y-1.5 hover:border-blue-500 transition-all duration-200 outline-none focus:ring-2 focus:ring-blue-500"
            >
              <div className="w-16 h-16 rounded-2xl bg-blue-50 text-blue-600 flex shrink-0 items-center justify-center group-hover:bg-blue-600 group-hover:text-white transition-colors duration-200">
                <Icon className="w-8 h-8" />
              </div>
              <div className="min-w-0"><h2 className="text-lg font-bold text-gray-900 group-hover:text-blue-600 transition-colors duration-200">{displayLabel}</h2>
              <p className="text-sm text-gray-500 mt-1">{id === "houses" && category === "arenda" ? "Частные дома, коттеджи, таунхаусы" : subtitle}</p></div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
