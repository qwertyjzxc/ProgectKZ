"use client";

import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";

interface MoneyInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

export default function MoneyInput({ value, onChange, placeholder, className }: MoneyInputProps) {
  return (
    <Input
      type="text"
      inputMode="numeric"
      value={value ? formatNumber(value) : ""}
      onChange={e => {
        const raw = e.target.value.replace(/[^\d]/g, "");
        onChange(raw);
      }}
      placeholder={placeholder || "0"}
      className={"text-sm " + (className || "")}
    />
  );
}