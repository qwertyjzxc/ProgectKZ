"use client";

import { roomOptions } from "@/lib/room-options";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { pickerTrigger, popupOption } from "./ui/popover";

export const ROOM_FILTER_OPTIONS = [
  { value: "1", label: "1 комната" },
  { value: "2", label: "2 комнаты" },
  { value: "3", label: "3 комнаты" },
  { value: "4", label: "4 комнаты" },
  { value: "5+", label: "5 и более" },
];

export default function RoomCountSelect({ value, onChange }: {
  value: string;
  onChange: (value: string) => void;
}) {
  const selected = roomOptions(value);
  const label = selected.length === 1
    ? ROOM_FILTER_OPTIONS.find(option => option.value === selected[0])?.label
    : selected.join(", ");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={pickerTrigger} aria-label={"Количество комнат: " + (label || "Любое")}>
        <span className="min-w-0 flex-1 truncate">{label || "Любое"}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Количество комнат" className="min-w-44">
        <DropdownMenuItem className="justify-between" onClick={() => onChange("")}>
          Любое
          {!selected.length && <Check aria-hidden className="size-4 text-primary" />}
        </DropdownMenuItem>
        {ROOM_FILTER_OPTIONS.map(option => {
          const active = selected.includes(option.value);
          return (
            <button key={option.value} type="button" role="menuitemcheckbox" aria-checked={active} tabIndex={-1}
              className={popupOption + " flex w-full items-center justify-between px-2 py-2 aria-checked:text-primary"}
              onClick={() => onChange((active ? selected.filter(v => v !== option.value) : [...selected, option.value]).sort().join(", "))}>
              {option.label}
              {active && <Check aria-hidden className="size-4" />}
            </button>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
