"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import DatePicker from "@/components/DatePicker";
import RentalPeriodFields, { RentalTermButtons } from "@/components/RentalPeriodFields";
import { formatDateOnly, toISODate } from "@/lib/format";
import { readRentalPeriod, rentalDate, rentalStatus, RENTAL_STATUS_LABELS } from "@/lib/rental-period";
import type { Deal } from "@/lib/deal-types";

type Rental = Pick<Deal, "rental_start_date" | "rental_end_date" | "rental_released_at">;

export default function DealRentalPeriod({ deal, dealType, today, editable, onSaved }: {
  deal: Deal; dealType: string; today: string; editable: boolean; onSaved?: (period: Rental) => void;
}) {
  const [saved, setSaved] = useState<Rental>();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState("");
  const period = saved ?? deal;
  const previous = period.rental_end_date ?? null;
  const status = rentalStatus(period, today);
  const expired = status === "ended";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const validEnd = rentalDate(end);
    if (!validEnd || (previous ? validEnd <= previous : !readRentalPeriod(start, end))) {
      setError(previous ? "Выберите дату позднее текущего окончания аренды" : "Проверьте даты начала и окончания аренды");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/deals/" + deal.id + "/rental", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dealType, rentalStart: start, rentalEnd: validEnd, previousEnd: previous }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось сохранить аренду");
      setSaved(data);
      onSaved?.(data);
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить аренду");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{RENTAL_STATUS_LABELS[status]}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{period.rental_start_date && previous
            ? formatDateOnly(period.rental_start_date) + " — " + formatDateOnly(previous) + " включительно"
            : deal.rental_period || "Даты пока не указаны"}</p>
        </div>
        {!editing && editable && !expired && (
          <Button size="sm" variant="blue" onClick={() => {
            setStart(toISODate(deal.completion_date) || today);
            setEnd("");
            setError("");
            setEditing(true);
          }}>{previous ? "Продлить аренду" : "Указать даты"}</Button>
        )}
      </div>
      {editing && <form onSubmit={save} className="space-y-3">
        {previous ? (
          <div className="space-y-2">
            <div className="max-w-64">
              <p className="mb-1 text-xs text-muted-foreground">Новая дата окончания</p>
              <DatePicker aria-label="Новая дата окончания аренды" value={end} onChange={setEnd} />
            </div>
            <RentalTermButtons base={previous} end={end} onEnd={setEnd} disabled={saving} />
          </div>
        ) : <RentalPeriodFields start={start} end={end} onStart={setStart} onEnd={setEnd} />}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={saving} onClick={() => setEditing(false)}>Отмена</Button>
          <Button size="sm" variant="blue" type="submit" disabled={saving}>{previous ? "Продлить" : "Сохранить даты"}</Button>
        </div>
      </form>}
    </section>
  );
}
