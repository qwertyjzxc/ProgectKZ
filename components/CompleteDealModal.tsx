"use client";
import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Loader2, CheckCircle2, Plus, Trash2 } from "lucide-react";
import MoneyInput from "@/components/MoneyInput";
import Combobox from "@/components/Combobox";
import { useEscapeKey } from "@/lib/use-escape";
import { todayLocalISO, formatMoney } from "@/lib/format";
import { useProfile, profileName } from "@/lib/profile-context";
import { PARTICIPANT_ROLES, cleanParticipants, validateParticipants, type ParticipantKind } from "@/lib/deal-split";

interface PartRow { kind: ParticipantKind; name: string; role: string; percent: string }

const pctOf = (v: string) => { const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : 0; };

const PAYMENT_OPTIONS = ["Наличные", "Перечисление", "QR", "Удаленка"];

function normalizeObjectType(type?: string, propertyType?: string): string {
  if (propertyType === "houses") return "Дом";
  if (propertyType === "premises") return "Помещение";
  if (propertyType === "apartments") return "Квартира";
  if (type === "Дома" || type === "Дом") return "Дом";
  if (type === "Земля" || type === "Участок") return "Участок";
  if (type === "Помещения" || type === "Помещение") return "Помещение";
  if (type === "Квартиры" || type === "Квартира") return "Квартира";
  return "Квартира";
}

export default function CompleteDealModal({
  client,
  category,
  propertyType,
  onClose,
  onDone,
}: {
  client: {
    id: number;
    name: string;
    contract: string;
    amount: number;
    type?: string;
    phone?: string;
    district?: string;
    address?: string;
    jk?: string;
    rooms?: string;
    area?: string;
    area_unit?: string;
    furniture?: string;
    rental_period?: string;
    who_lives?: string;
    people_count?: number;
    notes?: string;
    completed?: string;
    broker?: string;
    date?: string;
    plot_type?: string;
    purpose?: string;
    communications?: string;
    access?: string;
    plot_shape?: string;
    relief?: string;
    restrictions?: string;
  };
  category: string;
  propertyType?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  useEscapeKey(onClose);
  const [objectType, setObjectType] = useState<string>(() => normalizeObjectType(client.type, propertyType));  const [dealKind, setDealKind] = useState<string>(() => (category === "prodaja" ? "Продажа" : "Аренда"));
  const [amount, setAmount] = useState(client.amount ? String(client.amount) : "");
  const [commission, setCommission] = useState("");
  const [contract, setContract] = useState(client.contract || "");
  const [contractDate, setContractDate] = useState(todayLocalISO());
  const [contractStatus, setContractStatus] = useState("Подписан");
  const [payment, setPayment] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [completionDate, setCompletionDate] = useState(todayLocalISO());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Совместная сделка: участники делят комиссию агентства, остаток — компании
  const { allProfiles } = useProfile();
  const employeeNames = useMemo(() => allProfiles.map(p => profileName(p)).filter(Boolean).sort(), [allProfiles]);
  const [joint, setJoint] = useState(false);
  const [parts, setParts] = useState<PartRow[]>([]);
  const commissionNum = parseFloat(commission) || 0;
  const totalPercent = parts.reduce((a, r) => a + pctOf(r.percent), 0);
  const companyPercent = Math.max(0, Math.round((100 - totalPercent) * 100) / 100);
  const companyAmount = Math.max(0, commissionNum - parts.reduce((a, r) => a + (commissionNum * pctOf(r.percent)) / 100, 0));

  const toggleJoint = (on: boolean) => {
    setJoint(on);
    if (on && parts.length === 0) {
      setParts([
        { kind: "employee", name: client.broker || "", role: "Брокер", percent: "" },
        { kind: "employee", name: "", role: "Брокер", percent: "" },
      ]);
    }
  };
  const updatePart = (i: number, patch: Partial<PartRow>) => setParts(prev => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completionDate) return setError("Укажите дату завершения сделки");
    if (!amount) return setError("Укажите сумму сделки");
    if (!contract.trim()) return setError("Укажите номер договора");
    if (!payment) return setError("Укажите способ оплаты");
    if (!commission && commission.trim() === "") return setError("Укажите сумму комиссии агентства");
    if (joint) {
      if (parts.some(r => !r.name.trim() && r.percent.trim())) return setError("Укажите имя участника или удалите строку");
      const splitError = validateParticipants(cleanParticipants(parts));
      if (splitError) return setError(splitError);
    }

    setLoading(true);
    setError("");

    const dealTypeMap: Record<string, string> = { "Квартира": "kvartiry", "Помещение": "pomescheniya", "Дом": "zemlya", "Участок": "zemlya" };
    const dealType = dealTypeMap[objectType] || "kvartiry";
    const dealCategory = dealKind === "Продажа" ? "pokupka" : "arenda";

    try {
      // 1. Сначала создаём сделку: если это упадёт, клиент останется
      // нетронутым (раньше было наоборот — клиент помечался завершённым,
      // а сделка не создавалась, отсюда расхождение счётчиков).
      const dealRes = await fetch("/api/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dealType,
          category: dealCategory,
          type: objectType,
          name: client.name || "Сделка",
          client: client.name || "",
          amount: parseFloat(amount) || 0,
          commission: parseFloat(commission) || 0,
          owner_name: ownerName,
          ...(joint ? { commission_split: { participants: parts } } : {}),
          stage: "Сделка закрыта",
          completed: "Сделка",
          // Дата обращения — дата клиента, а не день закрытия
          date: client.date || completionDate,
          contract: contract,
          phone: client.phone || "",
          district: client.district || "",
          rooms: client.rooms || "",
          area: client.area || "",
          address: client.address || "",
          jk: client.jk || "",
          broker: client.broker || "",
          // area_unit клиента осмыслен только для участков; квартиры/дома — м²
          area_unit: objectType === "Участок" || objectType === "Земля"
            ? (client.area_unit || "сот")
            : "м²",
          furniture: client.furniture || "",
          rental_period: client.rental_period || "",
          who_lives: client.who_lives || "",
          people_count: client.people_count || 1,
          notes: client.notes || "",
          plot_type: client.plot_type || "",
          purpose: client.purpose || "",
          communications: client.communications || "",
          access: client.access || "",
          plot_shape: client.plot_shape || "",
          relief: client.relief || "",
          restrictions: client.restrictions || "",
          payment,
          completion_date: completionDate,
          // Договор с клиентом (ТЗ): дата и статус уходят в сделку рядом с номером
          contract_date: contractDate,
          contract_status: contractStatus,
        }),
      });
      if (!dealRes.ok) {
        const errData = await dealRes.json().catch(() => ({}));
        throw new Error(errData.error || "Не удалось создать сделку");
      }
      const createdDeal = await dealRes.json().catch(() => null);
      const createdId = createdDeal && typeof createdDeal.id === "number" ? createdDeal.id : null;

      // 2. Помечаем клиента завершённым и переносим договор в его карточку.
      // При ошибке откатываем созданную сделку, чтобы не было сделки без завершённого клиента.
      const updRes = await fetch(`/api/clients/${category}/${client.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: objectType,
          contract: contract,
          contract_date: contractDate,
          contract_status: contractStatus,
          amount: parseFloat(amount) || 0,
          completed: "Сделка завершена",
        }),
      });
      if (!updRes.ok) {
        if (createdId) {
          await fetch(`/api/deals/${createdId}?type=${dealType}`, { method: "DELETE" }).catch(() => {});
        }
        const updErr = await updRes.json().catch(() => ({}));
        throw new Error(updErr.error || "Не удалось обновить клиента");
      }

      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg border max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-bold">Завершить сделку</h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <p className="text-sm text-gray-500">
            Клиент: <span className="font-medium text-gray-800">{client.name || "Без имени"}</span>
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Объект сделки *</label>
              <select value={objectType} onChange={e => setObjectType(e.target.value)} className="w-full h-9 rounded-lg border px-3 text-sm">
                <option>Квартира</option>
                <option>Помещение</option>
                <option>Дом</option>
                <option>Участок</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Тип сделки *</label>
              <select value={dealKind} onChange={e => setDealKind(e.target.value)} className="w-full h-9 rounded-lg border px-3 text-sm">
                <option>Аренда</option>
                <option>Продажа</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Сумма сделки, ₸ *</label>
              <MoneyInput value={amount} onChange={setAmount} placeholder="25 000 000" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Комиссия агентства, ₸ *</label>
              <MoneyInput value={commission} onChange={setCommission} placeholder="500 000" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Договор с клиентом — №</label>
              <Input value={contract} onChange={e => setContract(e.target.value)} placeholder="Например: 0265" className="text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата договора</label>
              <Input type="date" value={contractDate} onChange={e => setContractDate(e.target.value)} className="text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Статус договора</label>
              <select value={contractStatus} onChange={e => setContractStatus(e.target.value)} className="w-full h-9 rounded-lg border px-3 text-sm">
                <option>Не подписан</option>
                <option>Подписан</option>
                <option>Истёк</option>
                <option>Расторгнут</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Способ оплаты *</label>
              <select value={payment} onChange={e => setPayment(e.target.value)} className="w-full h-9 rounded-lg border px-3 text-sm">
                <option value="">— Не указано —</option>
                {PAYMENT_OPTIONS.map(o => <option key={o}>{o}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата завершения *</label>
              <Input type="date" value={completionDate} onChange={e => setCompletionDate(e.target.value)} className="text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Собственник</label>
              <Input value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="Имя собственника" className="text-sm" />
            </div>
          </div>

          <div className="rounded-xl border p-3 space-y-3">
            <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
              <input type="checkbox" checked={joint} onChange={e => toggleJoint(e.target.checked)} className="w-4 h-4" />
              Совместная сделка
            </label>
            {joint && (
              <div className="space-y-3">
                <p className="text-xs text-gray-500">Процент считается от комиссии агентства. Остаток достаётся компании.</p>
                {parts.map((r, i) => {
                  const amt = (commissionNum * pctOf(r.percent)) / 100;
                  return (
                    <div key={i} className="rounded-lg bg-gray-50 p-2 space-y-2">
                      <div className="flex gap-2 items-center">
                        <select value={r.kind} onChange={e => updatePart(i, { kind: e.target.value as ParticipantKind, name: "" })} className="h-9 rounded-lg border px-2 text-sm w-32 shrink-0">
                          <option value="employee">Сотрудник</option>
                          <option value="external">Внешний</option>
                        </select>
                        <div className="flex-1 min-w-0">
                          {r.kind === "employee" ? (
                            <Combobox value={r.name} onChange={v => updatePart(i, { name: v })} options={employeeNames} placeholder="Выберите сотрудника" />
                          ) : (
                            <Input value={r.name} onChange={e => updatePart(i, { name: e.target.value })} placeholder="Имя партнёра" className="text-sm" />
                          )}
                        </div>
                        <Button type="button" variant="ghost" size="icon" onClick={() => setParts(prev => prev.filter((_, idx) => idx !== i))} aria-label="Удалить участника">
                          <Trash2 className="w-4 h-4 text-gray-400" />
                        </Button>
                      </div>
                      <div className="flex gap-2 items-center">
                        <select value={r.role} onChange={e => updatePart(i, { role: e.target.value })} className="h-9 rounded-lg border px-2 text-sm flex-1 min-w-0">
                          {PARTICIPANT_ROLES.map(o => <option key={o}>{o}</option>)}
                        </select>
                        <div className="flex items-center gap-1 shrink-0">
                          <Input value={r.percent} onChange={e => updatePart(i, { percent: e.target.value.replace(/[^\d.,]/g, "") })} inputMode="decimal" placeholder="0" className="text-sm w-20 text-right" />
                          <span className="text-sm text-gray-500">%</span>
                        </div>
                        <span className="text-sm font-medium text-gray-800 w-28 text-right tabular-nums shrink-0">{amt ? formatMoney(amt) : "—"}</span>
                      </div>
                    </div>
                  );
                })}
                <Button type="button" variant="outline" size="sm" onClick={() => setParts(prev => [...prev, { kind: "employee", name: "", role: "Брокер", percent: "" }])} className="gap-1">
                  <Plus className="w-4 h-4" />Добавить участника
                </Button>
                <div className={"flex items-center justify-between rounded-lg px-3 py-2 text-sm " + (totalPercent > 100 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-800")}>
                  <span>Компания: <b>{totalPercent > 100 ? "—" : companyPercent + " %"}</b></span>
                  <b className="tabular-nums">{totalPercent > 100 ? "сумма больше 100%" : formatMoney(companyAmount)}</b>
                </div>
              </div>
            )}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="outline" type="button" onClick={onClose} size="sm">Отмена</Button>
            <Button type="submit" size="sm" className="bg-green-600 hover:bg-green-700 gap-2" disabled={loading}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {loading ? "Завершение..." : "Подтвердить"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}