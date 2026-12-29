"use client";

import { useState } from "react";
import { wholeTenge } from "@/lib/money-input";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";

interface MoneyInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

export default function MoneyInput({ value, onChange, placeholder, className }: MoneyInputProps) {
  const [invalid, setInvalid] = useState<string | null>(null);
  return (
    <>
    <Input
      type="text"
      inputMode="numeric"
      value={invalid ?? (value ? formatNumber(value) : "")}
      aria-invalid={invalid !== null}
      onChange={e => {
        const raw = wholeTenge(e.target.value);
        e.target.setCustomValidity(raw === null ? "Укажите сумму в целых тенге" : "");
        setInvalid(raw === null ? e.target.value : null);
        if (raw !== null) onChange(raw);
      }}
      placeholder={placeholder || "0"}
      className={"text-sm " + (className || "")}
    />
    {invalid && <span role="alert" className="text-xs text-red-600">Введите целую сумму в тенге</span>}
    </>
  );
}