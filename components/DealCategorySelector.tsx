"use client";

import { CategoryTile } from "@/components/ui/category-tile";
import { Home, Banknote, type LucideIcon } from "lucide-react";

const DEAL_CATEGORIES: { id: string; label: string; subtitle: string; icon: LucideIcon }[] = [
  { id: "arenda", label: "Аренда", subtitle: "Сделки по аренде недвижимости", icon: Home },
  { id: "pokupka", label: "Покупка", subtitle: "Сделки по покупке недвижимости", icon: Banknote },
];

export default function DealCategorySelector({ onSelect }: { onSelect: (category: string) => void }) {
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Сделки</h1>
        <p className="text-sm text-gray-500 mt-1">Выберите категорию сделки</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 max-w-3xl">
        {DEAL_CATEGORIES.map(({ id, label, subtitle, icon: Icon }) => (
          <CategoryTile
            key={id}
            icon={Icon}
            label={label}
            subtitle={subtitle}
            onClick={() => onSelect(id)}
          />
        ))}
      </div>
    </div>
  );
}
