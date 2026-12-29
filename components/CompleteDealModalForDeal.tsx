"use client";
import type { Deal } from "@/lib/deal-types";
import { useExistingDealSplit } from "@/components/DealSplitEditor";
import ContractNumberField, { useContractNumber } from "@/components/ContractNumberField";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import DatePicker from "@/components/DatePicker";
import RentalPeriodFields from "@/components/RentalPeriodFields";
import { X, Loader2, CheckCircle2 } from "lucide-react";
import MoneyInput from "@/components/MoneyInput";
import { useEscapeKey } from "@/lib/use-escape";
import { todayLocalISO, todayRuAlmaty, toISODate } from "@/lib/format";
import { readRentalPeriod } from "@/lib/rental-period";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { ownerListLink } from "@/lib/notify-links";
import DealObjectSelection, { useDealObjectPreview } from "@/components/DealObjectSelection";
import { parseDealObjectRef, type DealObjectRef } from "@/lib/deal-object-catalog";

export default function CompleteDealModalForDeal({
  deal,
  dealType,
  category,
  onClose,
  onDone,
}: {
  deal: Pick<Deal, "broker" | "broker_id" | "commission_split" | "commission"> & { id: number; name: string; contract?: string; amount?: number; type?: string; category?: string; date?: string;
    completion_date?: string; object_source?: string | null; object_ref?: string | null };
  dealType?: string;
  category?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  useEscapeKey(onClose);
  const [amount, setAmount] = useState(deal.amount ? String(deal.amount) : "");
  const [completionDate, setCompletionDate] = useState(todayLocalISO());
  const [rentalStart, setRentalStart] = useState(() => toISODate(todayRuAlmaty()));
  const [rentalEnd, setRentalEnd] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [commission, setCommission] = useState(deal.commission == null ? "" : String(deal.commission));
  const split = useExistingDealSplit(deal, dealType || "kvartiry", deal.broker || "", commission, loading, setError);
  const [object, setObject] = useState<DealObjectRef | undefined>(() => {
    const source = deal.object_source === "INTERNAL" ? "ours" : deal.object_source?.startsWith("KRISHA_") ? "krisha" : "";
    return parseDealObjectRef(source, deal.object_ref) ?? undefined;
  });
  const dealCategory = deal.category || category || "arenda";
  const contractField = useContractNumber(dealCategory, deal.contract, true);
  const isRental = dealCategory === "arenda";
  const completionLabel = isRental ? "Дата оформления" : "Дата завершения";
  const preview = useDealObjectPreview(object, dealCategory);

  const needContract = !deal.contract;
  const needAmount = !deal.amount;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (contractField.busy || loading || split.loading) return;
    if (!completionDate) return setError(isRental ? "Укажите дату оформления аренды" : "Укажите дату завершения сделки");
    if (isRental && !readRentalPeriod(rentalStart, rentalEnd)) return setError("Проверьте даты начала и окончания аренды");
    if (!amount) return setError("Укажите сумму сделки");
    if (!object || !preview?.data) return setError("Выберите доступный объект со связанным собственником");

    if (!commission.trim() || !(Number(commission) >= 0)) return setError("Укажите комиссию или введите 0");
    if (split.error) return setError(split.error);
    setLoading(true);
    setError("");

    try {
      const res = await fetch(`/api/deals/${deal.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contract: contractField.value.trim(), contractAuto: contractField.automatic,
          amount: parseFloat(amount) || 0,
          commission: Number(commission),
          ...split.patch,
          completed: "Сделка",
          stage: "Сделка закрыта",
          // Дату обращения не трогаем — у сделки она уже есть, иначе
          // затрётся датой закрытия. completion_date — день закрытия.
          ...(deal.date ? { date: deal.date } : {}),
          completion_date: completionDate,
          // Таблицу определяет dealType (ключ вкладки); type не подменяем ключом —
          // иначе в колонку типа попадает «kvartiry» и select в форме пустеет.
          dealType: dealType || undefined,
          ...(deal.type && !["kvartiry", "pomescheniya", "zemlya"].includes(deal.type) ? { type: deal.type } : {}),
          category: dealCategory,
          name: deal.name,
          object,
          ...(isRental ? { rentalStart, rentalEnd } : {}),
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Не удалось обновить сделку");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="complete-existing-deal-title" className="flex h-dvh w-full max-w-4xl flex-col border bg-card sm:h-auto sm:max-h-[92dvh] sm:rounded-2xl shadow-xl" onClick={e => e.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b px-4 py-4 sm:px-6">
          <div className="min-w-0"><h2 id="complete-existing-deal-title" className="text-xl font-semibold tracking-tight">Завершить сделку</h2>
            <p className="mt-1 text-sm text-gray-500">{deal.name || "Без имени"}</p></div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть окно"><X className="size-5" /></Button>
        </header>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50/50 p-3 sm:p-4 grid content-start items-start gap-3 md:grid-cols-2">
          <section className="space-y-3 rounded-xl border bg-card p-4">
          <h3 className="text-base font-semibold">Объект сделки</h3>
          <DealObjectSelection category={dealCategory} selected={object} onSelect={setObject} disabled={loading} />
          {preview?.error && <p role="alert" className="text-sm text-red-600">{preview.error}</p>}
          {preview?.data && <div className="rounded-lg border border-blue-100 bg-blue-50/70 p-3 text-sm">
            <p className="font-medium">{preview.data.title}</p>
            {preview.data.address && <p>{preview.data.address}</p>}
            <p>Собственник <LinkedRecordLink className="text-blue-700 hover:underline" href={ownerListLink("owners", preview.data.owner.id)}>{preview.data.owner.name}</LinkedRecordLink></p>
          </div>}
          {isRental && <RentalPeriodFields start={rentalStart} end={rentalEnd} onStart={setRentalStart} onEnd={setRentalEnd} />}
          </section>
          <section className="space-y-3 rounded-xl border bg-card p-4">
          <h3 className="text-base font-semibold">Договор и даты</h3>
          <label className="block text-xs text-gray-500">Комиссия агентства, ₸ *
            <MoneyInput value={commission} onChange={setCommission} placeholder="0" />
          </label>
          {needContract && (
            <ContractNumberField field={contractField} />
          )}
          {needAmount && (
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Сумма сделки, ₸ *</label>
              <MoneyInput value={amount} onChange={setAmount} placeholder="25 000 000" />
            </div>
          )}

          {!needContract && !needAmount && (
            <p className="text-sm text-gray-500">Договор и сумма уже указаны.</p>
          )}

          <div>
            <label className="text-xs text-gray-500 mb-1 block">{completionLabel}</label>
            <DatePicker aria-label={completionLabel} value={completionDate} onChange={setCompletionDate} placeholder="Выберите дату" />
          </div>

          </section>
          {split.field}
          </div>
          <footer className="shrink-0 border-t bg-card px-4 py-3 sm:px-6">
            {error && <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="outline" type="button" onClick={onClose}>Отмена</Button>
            <Button type="submit" variant="blue" disabled={split.loading || loading || contractField.busy || !preview?.data}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {loading ? "Сохраняем…" : "Завершить сделку"}
            </Button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
