"use client";

import DatePicker from "@/components/DatePicker";
import { Button } from "@/components/ui/button";
import { rentalEndAfterMonths } from "@/lib/rental-period";

const TERMS = [{ months: 1, label: "+1 месяц" }, { months: 6, label: "+6 месяцев" }, { months: 12, label: "+12 месяцев" }];

export function RentalTermButtons({ base, end, onEnd, includeStartDay, disabled }: {
  base: string; end: string; onEnd: (value: string) => void; includeStartDay?: boolean; disabled?: boolean;
}) {
  return <div className="flex flex-wrap gap-1.5" role="group" aria-label="Быстрый выбор срока аренды">
    {TERMS.map(({ months, label }) => {
      const date = rentalEndAfterMonths(base, months, includeStartDay);
      const selected = !!date && end === date;
      return <Button key={months} type="button" size="sm" variant={selected ? "blue" : "outline"}
        aria-pressed={selected} disabled={disabled || !date} onClick={() => { if (date) onEnd(date); }}>
        {label}
      </Button>;
    })}
  </div>;
}

export default function RentalPeriodFields({ start, end, onStart, onEnd }: {
  start: string;
  end: string;
  onStart: (value: string) => void;
  onEnd: (value: string) => void;
}) {
  return (
    <fieldset className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2">
      <legend className="px-1 text-sm font-medium">Срок аренды</legend>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Начало аренды</p>
        <DatePicker aria-label="Начало аренды" value={start} onChange={value => {
          const term = TERMS.find(({ months }) => rentalEndAfterMonths(start, months, true) === end);
          onStart(value);
          if (term) onEnd(rentalEndAfterMonths(value, term.months, true) ?? "");
        }} />
      </div>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Окончание аренды включительно</p>
        <DatePicker aria-label="Окончание аренды" value={end} onChange={onEnd} />
      </div>
      <div className="sm:col-span-2">
        <p className="mb-1 text-xs text-muted-foreground">Быстрый выбор срока</p>
        <RentalTermButtons base={start} end={end} onEnd={onEnd} includeStartDay />
      </div>
    </fieldset>
  );
}
