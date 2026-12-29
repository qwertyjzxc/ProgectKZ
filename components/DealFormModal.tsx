"use client";

import { useExistingDealSplit } from "@/components/DealSplitEditor";
import ContractNumberField, { useContractNumber } from "@/components/ContractNumberField";
import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useState, useRef } from "react";
import { useEscapeKey } from "@/lib/use-escape";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import PhoneInput from "@/components/PhoneInput";
import MoneyInput from "@/components/MoneyInput";
import { type Deal, type DealFormValues, isClosedDeal } from "@/lib/deal-types";
import { CONTRACT_KINDS } from "@/lib/client-status";
import { toISODate } from "@/lib/format";
import { fileViewHref } from "@/lib/file-links";
import { Upload, Trash2, FileText, X, Loader2 } from "lucide-react";

import { PAYMENT_OPTIONS, RENT_PAYMENT_OPTIONS } from "@/lib/client-preferences";

export default function DealFormModal({ deal, onClose, onSave, dealType }: {
  deal: Deal; onClose: () => void; onSave: (d: DealFormValues) => void | Promise<void>; dealType: string;
}) {
  const contractField = useContractNumber(deal.category, deal.contract);
  const [contractKind, setContractKind] = useState(deal.contract_kind || "");
  const [name, setName] = useState(deal.name || "");
  const [phone, setPhone] = useState(deal.phone || "");
  const [amount, setAmount] = useState(deal.amount ? String(deal.amount) : "");
  const [notes, setNotes] = useState(deal.notes || "");
  const [completionDate, setCompletionDate] = useState(toISODate(deal.completion_date || "") || "");
  const [broker, setBroker] = useState(deal.broker || "");
  const [payment, setPayment] = useState(deal.payment || "");
  const [commission, setCommission] = useState(deal.commission != null ? String(deal.commission) : "");
  const [expenses, setExpenses] = useState(deal.expenses == null ? "" : String(deal.expenses));
  const [documents, setDocuments] = useState<{ name: string; url: string }[]>(() => {
    const raw = deal.documents;
    if (!raw) return [];
    try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : []; }
    catch { return [{ name: raw, url: raw }]; }
  });
  const [docUploading, setDocUploading] = useState(false);
  const [docError, setDocError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const dismiss = () => { if (!saving && !docUploading) onClose(); };
  useEscapeKey(dismiss);
  const submitRef = useRef(false);
  const split = useExistingDealSplit(deal, dealType, broker, commission, saving, setSaveError);

  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length) return;
    setDocUploading(true);
    setDocError("");
    try {
      const fd = new FormData();
      for (const f of Array.from(files)) fd.append("files", f);
      const res = await fetch("/api/deals/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) setDocError((data.error as string) || "Не удалось загрузить файлы");
      else {
        if (data.errors) setDocError(data.errors as string);
        if (data.files?.length) setDocuments(prev => [...prev, ...data.files]);
      }
    } catch {
      setDocError("Не удалось загрузить файлы");
    }
    setDocUploading(false);
    e.target.value = "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Двойной клик кнопки или Enter+клик раньше слали два POST/PUT на сервер —
    // в БД появлялась дублирующая сделка (и две записи в журнале/уведомлениях).
    if (split.loading || submitRef.current || contractField.busy || docUploading) return;
    if (isClosedDeal(deal.completed)) {
      if (!amount.trim() || !(Number(amount) > 0)) return setSaveError("Укажите положительную сумму сделки");
      if (!commission.trim() || !(Number(commission) >= 0)) return setSaveError("Укажите комиссию или введите 0");
      if (!completionDate) return setSaveError("Укажите дату оформления сделки");
    }
    setSaveError("");
    if (split.error) return setSaveError(split.error);
    submitRef.current = true;
    setSaving(true);
    try {
      await onSave({
        name, phone, contract: contractField.value, contractAuto: contractField.automatic, contract_kind: contractKind, amount: Number(amount) || 0,
        commission: Number(commission) || 0, expenses: expenses.trim() === "" ? null : Number(expenses),
        ...split.patch,
        payment, notes, broker, completion_date: completionDate, dealType,
        documents: JSON.stringify(documents),
      });
    } catch (error) {
      setSaveError(error instanceof TypeError ? "Нет связи с сервером. Повторите сохранение."
        : error instanceof Error ? error.message : "Ошибка сохранения");
    } finally {
      submitRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) dismiss(); }}>
      <div className="bg-card sm:rounded-2xl shadow-xl w-full max-w-6xl max-h-[100dvh] sm:max-h-[92dvh] flex flex-col border" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b shrink-0">
          <h2 className="text-lg font-semibold tracking-tight">Редактировать сделку</h2>
          <Button variant="ghost" size="icon" onClick={dismiss} disabled={saving || docUploading}><X className="w-4 h-4" /></Button>
        </div>
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto bg-gray-50/50 p-3 sm:p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div><label className="text-xs text-gray-500 mb-1 block">Имя</label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Фамилия Имя" required className="text-sm" /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Телефон</label><PhoneInput value={phone} onChange={setPhone} className="h-9" /></div>
            <div className="min-w-0 break-words rounded-lg bg-blue-50 px-3 py-2 text-sm sm:col-span-2">
              <p className="font-medium">{[deal.type, deal.address].filter(Boolean).join(" · ") || "Объект не указан"}</p>
              {deal.owner_name && <p>Собственник {deal.owner_name}</p>}
            </div>
            <div><label className="text-xs text-gray-500 mb-1 block">Сумма сделки, ₸</label><MoneyInput value={amount} onChange={setAmount} placeholder="25000000" /></div>
            <ContractNumberField field={contractField} />
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Вид договора</label>
              <Select aria-label="Вид договора" value={contractKind} onChange={setContractKind}>
                <SelectOption value="">Не указано</SelectOption>
                {CONTRACT_KINDS.map(o => <SelectOption key={o}>{o}</SelectOption>)}
              </Select>
            </div>
            <div><label className="text-xs text-gray-500 mb-1 block">Комиссия агентства, ₸</label><MoneyInput value={commission} onChange={setCommission} placeholder="500 000" /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Расходы по сделке, ₸</label><MoneyInput value={expenses} onChange={setExpenses} placeholder="Не внесены" /></div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Способ оплаты</label>
              <Select aria-label="Способ оплаты" value={payment} onChange={setPayment}><SelectOption value="">Не указано</SelectOption>{(["arenda", "Аренда"].includes(deal.category) ? RENT_PAYMENT_OPTIONS : [...new Set([...PAYMENT_OPTIONS, ...(payment ? [payment] : [])])]).map(o => <SelectOption key={o}>{o}</SelectOption>)}</Select>
            </div>
            <div><label className="text-xs text-gray-500 mb-1 block">Дата завершения</label><DatePicker aria-label="Дата завершения сделки" value={completionDate} onChange={setCompletionDate} /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Брокер</label><Input value={broker} onChange={e => setBroker(e.target.value)} placeholder="Имя брокера" className="text-sm" /></div>
            {split.field}
            <div className="min-w-0 sm:col-span-1 lg:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Документы</label>
              <div className="border-2 border-dashed border-gray-200 rounded-lg p-3 space-y-2">
                {documents.length> 0 && (
                  <div className="space-y-1.5">
                    {documents.map((doc, i) => (
                      <div key={i} className="flex items-center gap-2 bg-gray-50 rounded-lg px-3 py-2 group">
                        <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                        <a href={fileViewHref(doc.url)} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline truncate flex-1">{doc.name}</a>
                        <button type="button" onClick={() => setDocuments(prev => prev.filter((_, idx) => idx !== i))} className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-all"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    ))}
                  </div>
                )}
                {docError && <p className="text-xs text-red-600">{docError}</p>}
                <label className={"flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors " + (docUploading ? "bg-gray-50 text-gray-400" : "hover:bg-blue-50 hover:border-blue-300 text-gray-500 hover:text-blue-600")}>
                  <Upload className="w-4 h-4" />
                  <span className="text-sm">{docUploading ? "Загрузка..." : "Загрузить файл"}</span>
                  <input type="file" multiple className="hidden" onChange={handleDocUpload} disabled={docUploading} accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png" />
                </label>
              </div>
            </div>
            <div className="min-w-0 lg:col-span-2"><label className="text-xs text-gray-500 mb-1 block">Заметки</label><textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} placeholder="Заметки..." className="w-full rounded-lg border px-3 py-2 text-sm resize-y" /></div>
          </div>
          <div className="sticky bottom-0 z-10 -mx-3 sm:-mx-5 -mb-3 sm:-mb-5 flex flex-wrap justify-end gap-2 border-t bg-card p-3 sm:px-5">
            {saveError && <p role="alert" className="mr-auto text-sm text-red-600">{saveError}</p>}
            <Button variant="outline" type="button" onClick={dismiss} disabled={saving || docUploading} size="sm">Отмена</Button>
            <Button type="submit" variant="blue" disabled={split.loading || saving || contractField.busy || docUploading}>{saving && <Loader2 className="w-4 h-4 animate-spin inline mr-1" />}Сохранить</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
