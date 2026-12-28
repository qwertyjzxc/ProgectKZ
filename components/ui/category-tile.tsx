import type { LucideIcon } from "lucide-react";

type CategoryTileProps = {
  icon: LucideIcon;
  label: string;
  subtitle: string;
  onClick: () => void;
  onIntent?: () => void;
};

export function CategoryTile({ icon: Icon, label, subtitle, onClick, onIntent }: CategoryTileProps) {
  return (
    <button type="button" onClick={onClick} onMouseEnter={onIntent} onFocus={onIntent} onPointerDown={onIntent}
      className="crm-tile group flex flex-col items-center justify-center p-5 text-center lg:p-8">
      <span className="mb-4 grid size-12 place-items-center rounded-xl bg-blue-50 text-blue-700">
        <Icon className="size-6" strokeWidth={1.6} />
      </span>
      <span className="text-lg font-semibold text-gray-900 group-hover:text-blue-700">{label}</span>
      <span className="mt-1 text-sm text-gray-500">{subtitle}</span>
    </button>
  );
}
