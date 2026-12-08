"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DatePicker from "@/components/DatePicker";
import RentalPeriodFields from "@/components/RentalPeriodFields";
import { X, Loader2, CheckCircle2 } from "lucide-react";
import MoneyInput from "@/components/MoneyInput";
import { useEscapeKey } from "@/lib/use-escape";
import { todayLocalISO, todayRuAlmaty, toISODate } from "@/lib/format";
import { readRentalPeriod } from "@/lib/rental-period";
import DealObjectSelection, { useDealObjectPreview } from "@/components/DealObjectSelection";
import { parseDealObjectRef, type DealObjectRef } from "@/lib/deal-object-catalog";

export default function CompleteDealModalForDeal({
  deal,
  dealType,
  category,
  onClose,
  onDone,
}: {
  deal: { id: number; name: string; contract?: string; amount?: number; type?: string; category?: string; date?: string;
    completion_date?: string; object_source?: string | null; object_ref?: string | null };
  dealType?: string;
  category?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  useEscapeKey(onClose);
  const [contract, setContract] = useState(deal.contract || "");
  const [amount, setAmount] = useState(deal.amount ? String(deal.amount) : "");
  const [completionDate, setCompletionDate] = useState(todayLocalISO());
  const [rentalStart, setRentalStart] = useState(() => toISODate(todayRuAlmaty()));
  const [rentalEnd, setRentalEnd] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [object, setObject] = useState<DealObjectRef | undefined>(() => {
    const source = deal.object_source === "INTERNAL" ? "ours" : deal.object_source?.startsWith("KRISHA_") ? "krisha" : "";
    return parseDealObjectRef(source, deal.object_ref) ?? undefined;
  });
  const dealCategory = deal.category || category || "arenda";
  const isRental = dealCategory === "arenda";
  const completionLabel = isRental ? "Дата оформления" : "Дата завершения";
  const preview = useDealObjectPreview(object, dealCategory);

  const needContract = !deal.contract;
  const needAmount = !deal.amount;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completionDate) return setError(isRental ? "Укажите дату оформления аренды" : "Укажите дату завершения сделки");
    if (isRental && !readRentalPeriod(rentalStart, rentalEnd)) return setError("Проверьте даты начала и окончания аренды");
    if (!amount) return setError("Укажите сумму сделки");
    if (!object || !preview?.data) return setError("Выберите доступный объект со связанным собственником");

    setLoading(true);
    setError("");

    try {
      const res = await fetch(`/api/deals/${deal.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contract: contract.trim(),
          amount: parseFloat(amount) || 0,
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
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92vh] overflow-y-auto border" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-bold">{isRental ? "Оформить аренду" : "Завершить сделку"}</h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <p className="text-sm text-gray-500">
            Сделка: <span className="font-medium text-gray-800">{deal.name || "Без имени"}</span>
          </p>
          <DealObjectSelection category={dealCategory} onSelect={setObject} disabled={loading} />
          {preview?.error && <p role="alert" className="text-sm text-red-600">{preview.error}</p>}
          {preview?.data && <div className="rounded-lg bg-blue-50 p-2 text-sm">
            <p className="font-medium">{preview.data.title}</p>
            {preview.data.address && <p>{preview.data.address}</p>}
            <p>Собственник {preview.data.owner.name}</p>
          </div>}
          {isRental && <RentalPeriodFields start={rentalStart} end={rentalEnd} onStart={setRentalStart} onEnd={setRentalEnd} />}

{needContract && (
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Номер договора, если присвоен</label>
              <Input value={contract} onChange={e => setContract(e.target.value)} placeholder="Например: ПК-2026-001" className="text-sm" />
            </div>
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

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="outline" type="button" onClick={onClose} size="sm">Отмена</Button>
            <Button type="submit" size="sm" variant="blue" disabled={loading || !preview?.data}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {loading ? "Сохраняем…" : isRental ? "Оформить аренду" : "Завершить"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
