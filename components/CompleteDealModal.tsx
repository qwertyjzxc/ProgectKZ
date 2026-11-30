"use client";
import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Loader2, CheckCircle2, Plus, Trash2 } from "lucide-react";
import MoneyInput from "@/components/MoneyInput";
import Combobox from "@/components/Combobox";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import DealCatalogLookup, { type DealCatalogHit } from "@/components/DealCatalogLookup";
import type { ClientObjectItem } from "@/lib/client-objects";
import type { Client } from "@/lib/client-types";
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
  client: Client;
  category: string;
  propertyType?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  useEscapeKey(onClose);
  const [objectType, setObjectType] = useState(() => normalizeObjectType(client.type, propertyType));
  const [mode, setMode] = useState<"linked" | "catalog" | "manual">("manual");
  const [linkedObjects, setLinkedObjects] = useState<ClientObjectItem[]>();
  const [loadingObjectsError, setLoadingObjectsError] = useState(false);
  const [linkedId, setLinkedId] = useState("");
  const [catalogObject, setCatalogObject] = useState<DealCatalogHit>();
  const [manual, setManual] = useState({ address: "", district: "", jk: "", rooms: "", area: "", area_unit: "сот" });
  const setManualField = (field: keyof typeof manual, value: string) => setManual(prev => ({ ...prev, [field]: value }));
  const [amount, setAmount] = useState(client.amount ? String(client.amount) : "");
  const [commission, setCommission] = useState("");
  const [expenses, setExpenses] = useState("");
  const [contract, setContract] = useState("");
  const [contractDate, setContractDate] = useState("");
  const [contractStatus, setContractStatus] = useState("");
  const [payment, setPayment] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [owner, setOwner] = useState<DealCatalogHit>();
  const [brokerId, setBrokerId] = useState("");
  const [notes, setNotes] = useState("");
  const [documents, setDocuments] = useState<AttachmentFile[]>([]);
  const [uploadingDocuments, setUploadingDocuments] = useState(false);
  const [completionDate, setCompletionDate] = useState(todayLocalISO());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const operationKey = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      client_table: category === "prodaja" ? "clients_prodaja" : "clients_arenda",
      client_id: String(client.id),
    });
    fetch("/api/client-objects?" + params, { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error("Ошибка подборки");
        const data = await res.json();
        if (data.migrationMissing) throw new Error("Миграция подборки не применена");
        const items = data.items as ClientObjectItem[];
        if (!controller.signal.aborted) setLinkedObjects(items);
      })
      .catch(() => { if (!controller.signal.aborted) setLoadingObjectsError(true); });
    return () => controller.abort();
  }, [category, client.id]);

  // Совместная сделка: участники делят комиссию агентства, остаток — компании
  const { allProfiles } = useProfile();
  const employeeNames = useMemo(() => allProfiles.map(p => profileName(p)).filter(Boolean).sort(), [allProfiles]);
  const brokers = allProfiles.filter(p => p.is_active && profileName(p));
  const byId = brokers.find(p => p.id === client.broker_id);
  const assigned = byId ? [byId] : brokers.filter(p => client.broker && profileName(p) === client.broker);
  const effectiveBroker = assigned.length === 1 ? assigned[0].id : Number(brokerId) || null;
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
    if (loading || uploadingDocuments) return;
    if (!completionDate) return setError("Укажите дату завершения сделки");
    if (!amount) return setError("Укажите сумму сделки");
    if (!commission.trim()) return setError("Укажите сумму комиссии агентства");
    if (!effectiveBroker) return setError("Выберите ответственного брокера");
    const linked = linkedObjects?.find(item => String(item.id) === linkedId);
    const linkedRef = linked?.source === "krisha" ? linked.krisha_id : linked?.property_id;
    const object = mode === "manual"
      ? { source: "manual", type: objectType, ...manual }
      : mode === "catalog" ? catalogObject?.ref
      : linkedRef && linked && { source: linked.source, id: String(linkedRef) };
    if (!object) return setError("Выберите объект сделки или укажите адрес вручную");
    if (joint) {
      if (parts.some(r => !r.name.trim() && r.percent.trim())) return setError("Укажите имя участника или удалите строку");
      const splitError = validateParticipants(cleanParticipants(parts));
      if (splitError) return setError(splitError);
    }

    setLoading(true);
    setError("");

    try {
      operationKey.current ??= crypto.randomUUID();
      const res = await fetch("/api/deals/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: operationKey.current,
          clientId: client.id,
          clientCategory: category,
          object,
          owner: owner?.ref,
          ownerName,
          brokerId: effectiveBroker,
          amount: Number(amount),
          commission: Number(commission),
          expenses: expenses.trim() ? Number(expenses) : null,
          ...(joint ? { participants: parts } : {}),
          contract,
          contractDate,
          contractStatus,
          payment,
          completionDate,
          notes,
          documents,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || res.statusText);
        return;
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

          <div className="space-y-2">
            <label htmlFor="deal-object-source" className="text-xs text-gray-500 block">Объект сделки *</label>
            <Select id="deal-object-source" value={mode} onChange={next => setMode(next as typeof mode)}
>
              <SelectOption value="linked">Из подборки клиента</SelectOption>
              <SelectOption value="catalog">Найти в каталоге</SelectOption>
              <SelectOption value="manual">Ввести сведения вручную</SelectOption>
            </Select>
            {mode === "linked" && (
              <Select aria-label="Объект из подборки" value={linkedId} onChange={setLinkedId}
>
                <SelectOption value="">{loadingObjectsError ? "Не удалось загрузить подборку" : !linkedObjects
                  ? "Загрузка…" : linkedObjects.length ? "Выберите объект" : "В подборке пока нет объектов"}</SelectOption>
                {linkedObjects?.map(item => (
                  <SelectOption key={item.id} value={item.id}>{[item.title, item.address].filter(Boolean).join(" · ")}</SelectOption>
                ))}
              </Select>
            )}
            {mode === "catalog" && (
              <>
                <DealCatalogLookup onSelect={setCatalogObject} />
                {catalogObject && <p className="text-sm">{catalogObject.title} · {catalogObject.subtitle}</p>}
              </>
            )}
            {mode === "manual" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input aria-label="Адрес объекта" value={manual.address} onChange={e => setManualField("address", e.target.value)} placeholder="Адрес объекта" />
                <Select aria-label="Тип недвижимости" value={objectType} onChange={setObjectType}>
                  <SelectOption>Квартира</SelectOption>
                  <SelectOption>Помещение</SelectOption>
                  <SelectOption>Дом</SelectOption>
                  <SelectOption>Участок</SelectOption>
                </Select>
                <Input aria-label="Район" value={manual.district} onChange={e => setManualField("district", e.target.value)} placeholder="Район" />
                {objectType !== "Участок" && <Input aria-label="Жилой комплекс" value={manual.jk} onChange={e => setManualField("jk", e.target.value)} placeholder="Жилой комплекс" />}
                {["Квартира", "Дом"].includes(objectType) && <Input aria-label="Количество комнат" value={manual.rooms} onChange={e => setManualField("rooms", e.target.value)} placeholder="Комнат" />}
                <div className="flex items-center gap-2">
                  <Input aria-label="Площадь" value={manual.area} onChange={e => setManualField("area", e.target.value)} placeholder={objectType === "Участок" ? "Площадь участка" : "Площадь, м²"} />
                  {objectType === "Участок" && <Select aria-label="Единица площади" value={manual.area_unit} onChange={value => setManualField("area_unit", value)} className="w-auto shrink-0">
                    <SelectOption>сот</SelectOption><SelectOption>га</SelectOption>
                  </Select>}
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Тип сделки</label>
              <p className="text-sm">{category === "prodaja" ? "Продажа" : "Аренда"}</p>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Ответственный брокер *</label>
              {assigned.length === 1 ? <p className="text-sm">{profileName(assigned[0])}</p> : (
                <Select aria-label="Ответственный брокер" value={brokerId} onChange={setBrokerId}
>
                  <SelectOption value="">Выберите сотрудника</SelectOption>
                  {brokers.map(profile => <SelectOption key={profile.id} value={profile.id}>{profileName(profile)}</SelectOption>)}
                </Select>
              )}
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
              <label className="text-xs text-gray-500 mb-1 block">Расходы, ₸</label>
              <MoneyInput value={expenses} onChange={setExpenses} placeholder="При отсутствии расходов укажите 0" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Номер договора сделки, если присвоен</label>
              <Input value={contract} onChange={e => setContract(e.target.value)} placeholder="Например: 0265" className="text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата договора</label>
              <DatePicker aria-label="Дата подписания договора" value={contractDate} onChange={setContractDate} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Статус договора</label>
              <Select aria-label="Статус договора" value={contractStatus} onChange={setContractStatus}>
                <SelectOption value="">— Не указано —</SelectOption>
                <SelectOption>Не подписан</SelectOption>
                <SelectOption>Подписан</SelectOption>
                <SelectOption>Истёк</SelectOption>
                <SelectOption>Расторгнут</SelectOption>
              </Select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Способ оплаты</label>
              <Select aria-label="Способ оплаты" value={payment} onChange={setPayment}>
                <SelectOption value="">— Не указано —</SelectOption>
                {PAYMENT_OPTIONS.map(o => <SelectOption key={o}>{o}</SelectOption>)}
              </Select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата завершения *</label>
              <DatePicker aria-label="Дата завершения сделки" value={completionDate} onChange={setCompletionDate} />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-xs text-gray-500 block">Собственник</label>
            <p className="text-xs text-gray-500">Если у объекта уже есть собственник в CRM, он подставится автоматически.</p>
            {owner ? (
              <div className="flex items-center gap-2 text-sm">
                <span>{owner.title}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setOwner(undefined)}>Сбросить выбор</Button>
              </div>
            ) : (
              <>
                <DealCatalogLookup owners onSelect={setOwner} />
                <Input value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="Имя, если карточки собственника нет" className="text-sm" />
              </>
            )}
          </div>
          <div>
            <label htmlFor="deal-completion-notes" className="text-xs text-gray-500 mb-1 block">Комментарий</label>
            <textarea id="deal-completion-notes" value={notes} onChange={e => setNotes(e.target.value)}
              className="w-full rounded-lg border p-2 text-sm" rows={2} maxLength={5000} />
          </div>
          <FileUploader dealDocuments title="Документы сделки" files={documents} onChange={setDocuments}
            onUploadStateChange={setUploadingDocuments} />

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
                        <Select value={r.kind} onChange={next => updatePart(i, { kind: next as ParticipantKind, name: "" })} className="w-32 shrink-0">
                          <SelectOption value="employee">Сотрудник</SelectOption>
                          <SelectOption value="external">Внешний</SelectOption>
                        </Select>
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
                        <Select value={r.role} onChange={next => updatePart(i, { role: next })} className="flex-1 min-w-0">
                          {PARTICIPANT_ROLES.map(o => <SelectOption key={o}>{o}</SelectOption>)}
                        </Select>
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
                <div className={"flex items-center justify-between rounded-lg px-3 py-2 text-sm " + (totalPercent> 100 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-800")}>
                  <span>Компания: <b>{totalPercent> 100 ? "—" : companyPercent + " %"}</b></span>
                  <b className="tabular-nums">{totalPercent> 100 ? "сумма больше 100%" : formatMoney(companyAmount)}</b>
                </div>
              </div>
            )}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="outline" type="button" onClick={onClose} size="sm">Отмена</Button>
            <Button type="submit" size="sm" className="bg-green-600 hover:bg-green-700 gap-2" disabled={loading || uploadingDocuments}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {loading ? "Завершение..." : "Подтвердить"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
