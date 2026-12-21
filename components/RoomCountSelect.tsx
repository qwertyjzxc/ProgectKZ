"use client";

import { Select, SelectOption } from "@/components/ui/select";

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
  return (
    <Select aria-label="Количество комнат" value={value} onChange={onChange}>
      <SelectOption value="">Любые</SelectOption>
      {ROOM_FILTER_OPTIONS.map(option => (
        <SelectOption key={option.value} value={option.value}>{option.label}</SelectOption>
      ))}
    </Select>
  );
}
