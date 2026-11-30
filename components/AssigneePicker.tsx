"use client";
import { useRef } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { useProfile, profileName, profileInitials } from "@/lib/profile-context";
import { popupOption, popupSurface, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const avatarColors: Record<string, string> = {
  blue: "bg-blue-100 text-blue-600",
  green: "bg-green-100 text-green-600",
  purple: "bg-purple-100 text-purple-600",
  red: "bg-red-100 text-red-600",
  orange: "bg-orange-100 text-orange-600",
  teal: "bg-teal-100 text-teal-600",
  pink: "bg-pink-100 text-pink-600",
};

export default function AssigneePicker({
  value,
  onChange,
  placeholder = "Не назначен",
}: {
  value: number[];
  onChange: (ids: number[]) => void;
  placeholder?: string;
}) {
  const { allProfiles } = useProfile();
  const { id: panelId, open, setAnchor, setPanel, show: showPopover, hide: hidePopover, onToggle } = usePopover({ matchWidth: true });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const togglePanel = () => open ? hidePopover() : showPopover();

  const toggle = (id: number) => {
    onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id]);
  };

  return (
    <div>
      <div
        ref={setAnchor}
        className="flex min-h-9 cursor-pointer flex-wrap items-center gap-1.5 rounded-lg border border-input bg-card px-2 py-1.5 transition-colors hover:border-blue-400 focus-within:border-blue-500"
        onClick={togglePanel}
      >
        {value.length === 0 && <span className="px-1 text-sm text-gray-400">{placeholder}</span>}
        {value.map(id => {
          const p = allProfiles.find(x => x.id === id);
          if (!p) return null;
          const name = profileName(p) || p.username;
          const color = avatarColors[p.avatar_color || "blue"] || avatarColors.blue;
          return (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-gray-100 py-0.5 pl-0.5 pr-1.5">
              <span className={"flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold " + color}>{profileInitials(name)}</span>
              <span className="text-xs text-gray-700">{name}</span>
              <button
                type="button"
                onClick={e => { e.stopPropagation(); toggle(id); }}
                aria-label={"Убрать из исполнителей: " + name}
                className="text-gray-400 transition-colors hover:text-red-500"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
        <button ref={buttonRef} type="button" aria-label="Выбрать исполнителей" aria-haspopup="dialog"
          aria-expanded={open} aria-controls={panelId} className="ml-auto rounded text-muted-foreground"
          onClick={e => { e.stopPropagation(); togglePanel(); }}>
          <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
      </div>
        <div ref={setPanel} id={panelId} popover="auto" role="dialog" aria-label="Исполнители"
          className={cn(popupSurface, "w-0 p-1")} onToggle={onToggle}
          onKeyDown={e => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            hidePopover();
            buttonRef.current?.focus();
          }}>
          {allProfiles.length === 0 && <p className="px-3 py-2 text-xs text-gray-400">Нет профилей</p>}
          {allProfiles.map(p => {
            const name = profileName(p) || p.username;
            const color = avatarColors[p.avatar_color || "blue"] || avatarColors.blue;
            const selected = value.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id)}
                aria-pressed={selected}
                className={cn(popupOption, "flex w-full items-center gap-2 px-2 py-2", selected && "bg-blue-50 dark:bg-accent")}
              >
                <span className={"flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold " + color}>{profileInitials(name)}</span>
                <span className={"flex-1 truncate text-left text-xs " + (selected ? "font-medium text-gray-900" : "text-gray-600")}>{name}</span>
                {selected && <Check className="h-4 w-4 text-blue-600" />}
              </button>
            );
          })}
        </div>
    </div>
  );
}
