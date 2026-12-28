"use client";
import { useFormDraft } from "./useFormDraft";

import { Select as PickerSelect, SelectOption } from "@/components/ui/select";
import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Combobox from "@/components/Combobox";
import DatePicker from "@/components/DatePicker";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import PhoneInput, { formatPhone } from "@/components/PhoneInput";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import { getReference } from "@/lib/ref-cache";
import {
  CLIENT_FUNNEL_STATUSES, DEAL_DONE_STATUS, reasonsFor, needsReason, needsResumeDate,
  NEW_CLIENT_STATUS, activeClientStatus, availableClientTags, PREMISE_TYPES, FINISHING_TYPES,
  parseTags,
} from "@/lib/client-status";
import { SHYMKENT_DISTRICTS, SHYMKENT_JK } from "@/lib/shymkent";
import { useProfile, profileName } from "@/lib/profile-context";
import { type Client, type ClientFormData } from "@/lib/client-types";
import { CLIENT_SOURCE_OPTIONS, normalizeClientSource } from "@/lib/client-source";
import { PAYMENT_OPTIONS, isApartmentRental, contractTypeOptions, clientContractStatus } from "@/lib/client-preferences";
import { todayLocalISO, formatNumber } from "@/lib/format";
import { X } from "lucide-react";

function toDateInputValue(v: string): string {
  const m = (v || "").match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v || "")) return v;
  return "";
}

function fromDateInputValue(v: string): string {
  const m = (v || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return v;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <PickerSelect value={value} onChange={onChange}>
      <SelectOption value="">{label}</SelectOption>
      {options.map(opt => <SelectOption key={opt} value={opt}>{opt}</SelectOption>)}
    </PickerSelect>
  );
}

// ТЗ: Район и ЖК — множественный выбор. Значения хранятся строкой через
// запятую (совместимо со старыми данными и поиском), в UI — чипы.
function MultiCombobox({ value, onChange, options, placeholder }: { value: string[]; onChange: (v: string[]) => void; options: string[]; placeholder: string }) {
  const add = (v: string) => {
    const t = v.trim();
    if (!t || value.includes(t)) return;
    onChange([...value, t]);
  };
  return (
    <div className="space-y-1.5">
      {value.length> 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map(v => (
            <span key={v} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-700">
              {v}
              <button type="button" onClick={() => onChange(value.filter(x => x !== v))} className="text-blue-400 hover:text-blue-700">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <Combobox value="" onChange={add} options={options.filter(o => !value.includes(o))} placeholder={placeholder} />
    </div>
  );
}

function MultiChoice({ label, options, value, onChange }: {
  label: string;
  options: readonly string[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {[...new Set([...options, ...value])].map(option => {
        const checked = value.includes(option);
        return (
          <label key={option} className={"flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer select-none transition-colors " +
            (checked ? "bg-blue-50 border-blue-300 text-blue-700" : "bg-white border-gray-200 text-gray-600")}>
            <input type="checkbox" checked={checked} className="size-3.5 accent-blue-600"
              onChange={() => onChange(checked ? value.filter(item => item !== option) : [...value, option])} />
            {option}
          </label>
        );
      })}
    </div>
  );
}

function FormBlock({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={"min-w-0 rounded-xl border bg-card p-3 sm:p-4 space-y-3 " + className}>
      <h3 className="text-sm font-semibold text-gray-800">{title}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2.5">{children}</div>
    </section>
  );
}

// ТЗ: списки значений; сохранённое легаси-значение остаётся в списке,
// чтобы селект не «пустел» при редактировании старых карточек
function withLegacy(options: string[], current?: string): string[] {
  return current && !options.includes(current) ? [...options, current] : options;
}

const FURNITURE_OPTIONS = ["Любая", "Полная", "Частичная", "Без мебели"];
const RENTAL_PERIOD_OPTIONS = ["Долгосрочно", "Краткосрочно", "Не определено"];
const WHO_LIVES_OPTIONS = ["Один", "Пара", "Семья", "Сотрудники компании", "Другое"];
const PETS_OPTIONS = ["Нет", "Есть", "Не указано"];
const CONTRACT_STATUS_OPTIONS = ["Не подписан", "Подписан", "Расторгнут"];

function splitMulti(v?: string): string[] {
  return (v || "").split(",").map(s => s.trim()).filter(Boolean);
}

export default function ClientFormModal({ client, onClose, onSave, defaultType, category }: { client?: Client; onClose: () => void; onSave: (data: ClientFormData) => Promise<void>; defaultType?: string; category?: "arenda" | "prodaja" }) {
  const { currentProfile, allProfiles } = useProfile();
  const [saving, setSaving] = useState(false);
  const [contractBusy, setContractBusy] = useState(false);
  const [documentsBusy, setDocumentsBusy] = useState(false);
  const brokerNames = useMemo(() => allProfiles.map(p => profileName(p)).filter(Boolean).sort(), [allProfiles]);
  const [districtOptions, setDistrictOptions] = useState<string[]>(SHYMKENT_DISTRICTS);
  const [jkOptions, setJkOptions] = useState<string[]>(SHYMKENT_JK);
  const isArenda = category !== "prodaja";

  // --- Основное ---
  const [type, setType] = useState(client?.type || defaultType || "");
  const [date, setDate] = useState(client?.date ? toDateInputValue(client.date) : todayLocalISO());
  const [name, setName] = useState(client?.name || "");
  const [source, setSource] = useState(() => normalizeClientSource(client?.source));
  const [phone, setPhone] = useState(client?.phone ? formatPhone(client.phone) : "");
  const [broker, setBroker] = useState(client ? client.broker : profileName(currentProfile));
  const [completed, setCompleted] = useState(client ? activeClientStatus(client.completed) : NEW_CLIENT_STATUS);
  const [reason, setReason] = useState(client?.reason || "");
  const [statusComment, setStatusComment] = useState(client?.status_comment || "");
  const [resumeDate, setResumeDate] = useState(client?.resume_date || "");

  // --- Что ищет клиент ---
  const [districts, setDistricts] = useState<string[]>(() => splitMulti(client?.district));
  const [jks, setJks] = useState<string[]>(() => splitMulti(client?.jk));
  const [address, setAddress] = useState(client?.address || "");
  const [rooms, setRooms] = useState(client?.rooms || "");
  // Площадь: у земли — одно поле с единицами (легаси), у остальных — от/до
  const [area, setArea] = useState(client?.area || "");
  const [areaMin, setAreaMin] = useState(client?.area_min != null ? String(client.area_min) : "");
  const [areaMax, setAreaMax] = useState(client?.area_max != null ? String(client.area_max) : "");
  const [areaUnit, setAreaUnit] = useState(client?.area_unit || "сот");
  // ТЗ: «Бюджет от» + «Бюджет до»; одно число — только «до»
  const [amountFrom, setAmountFrom] = useState(client?.amount_min != null && client.amount_min> 0 ? formatNumber(client.amount_min) : "");
  const [amountTo, setAmountTo] = useState(client?.amount && client.amount> 0 ? formatNumber(client.amount) : "");
  const [furniture, setFurniture] = useState<string[]>(() => splitMulti(client?.furniture));
  // Земля-специфика
  const [plotType, setPlotType] = useState(client?.plot_type || "");
  const [purpose, setPurpose] = useState(client?.purpose || "");
  const [communications, setCommunications] = useState(client?.communications || "");
  const [access, setAccess] = useState(client?.access || "");
  const [plotShape, setPlotShape] = useState(client?.plot_shape || "");
  const [relief, setRelief] = useState(client?.relief || "");
  const [restrictions, setRestrictions] = useState(client?.restrictions || "");
  // Помещение-специфика
  const [premiseType, setPremiseType] = useState(() => splitMulti(client?.premise_type));
  const [finishing, setFinishing] = useState(() => splitMulti(client?.finishing));

  // --- Условия аренды / покупки ---
  const [rentalPeriod, setRentalPeriod] = useState(client?.rental_period || "");
  const [moveInDate, setMoveInDate] = useState(client?.move_in_date ? toDateInputValue(client.move_in_date) : "");
  const [whoLives, setWhoLives] = useState(client?.who_lives || "");
  const [peopleCount, setPeopleCount] = useState(client?.people_count ? String(client.people_count) : "1");
  const [pets, setPets] = useState(client?.pets || "");
  const [petDetails, setPetDetails] = useState(client?.pet_details || "");
  const [paymentMethod, setPaymentMethod] = useState(client?.payment_method || "");
  const apartmentRental = isApartmentRental(category, type);

  // --- Договор с клиентом ---
  const [contract, setContract] = useState(client?.contract || "");
  const [contractComment, setContractComment] = useState(client?.contract_comment || "");
  const [contractStatus, setContractStatus] = useState(() => clientContractStatus(client?.contract_status, client?.contract_valid_until));
  const [contractType, setContractType] = useState(client?.contract_type || "");
  const [contractDate, setContractDate] = useState(client?.contract_date ? toDateInputValue(client.contract_date) : "");
  const [contractValidUntil, setContractValidUntil] = useState(client?.contract_valid_until ? toDateInputValue(client.contract_valid_until) : "");
  const [contractFile, setContractFile] = useState<AttachmentFile[]>(() => {
    try {
      const p = JSON.parse(client?.contract_file || "null");
      return p && typeof p === "object" && p.name && p.url ? [p] : [];
    } catch {
      return [];
    }
  });

  // --- Дополнительно ---
  const [preferences, setPreferences] = useState(client?.preferences || "");
  const [notes, setNotes] = useState(client?.notes || "");
  const [tags, setTags] = useState<string[]>(() => parseTags(client?.tags));
  const [documents, setDocuments] = useState<AttachmentFile[]>(() => {
    try {
      const p = JSON.parse(client?.documents || "[]");
      return Array.isArray(p) ? p : [];
    } catch {
      return client?.documents ? [{ name: client.documents, url: client.documents }] : [];
    }
  });
  const [formError, setFormError] = useState("");

  const { dismiss, clear, cancel, dialogs } = useFormDraft(
    !client && currentProfile ? ["client", currentProfile.id, category, defaultType].join(":") : null,
    { type, date, name, source, phone, broker, completed,
      reason, statusComment, resumeDate, districts, jks, address, rooms,
      area, areaMin, areaMax, areaUnit, amountFrom, amountTo, furniture,
      plotType, purpose, communications, access, plotShape, relief, restrictions,
      premiseType, finishing, rentalPeriod, moveInDate, whoLives, peopleCount, pets,
      petDetails, paymentMethod, contract, contractComment, contractStatus, contractType, contractDate,
      contractValidUntil, contractFile, preferences, notes, tags, documents },
    draft => {
      setType(draft.type);
      setDate(draft.date);
      setName(draft.name);
      setSource(draft.source);
      setPhone(draft.phone);
      setBroker(draft.broker);
      setCompleted(draft.completed);
      setReason(draft.reason);
      setStatusComment(draft.statusComment);
      setResumeDate(draft.resumeDate);
      setDistricts(draft.districts);
      setJks(draft.jks);
      setAddress(draft.address);
      setRooms(draft.rooms);
      setArea(draft.area);
      setAreaMin(draft.areaMin);
      setAreaMax(draft.areaMax);
      setAreaUnit(draft.areaUnit);
      setAmountFrom(draft.amountFrom);
      setAmountTo(draft.amountTo);
      setFurniture(draft.furniture);
      setPlotType(draft.plotType);
      setPurpose(draft.purpose);
      setCommunications(draft.communications);
      setAccess(draft.access);
      setPlotShape(draft.plotShape);
      setRelief(draft.relief);
      setRestrictions(draft.restrictions);
      setPremiseType(draft.premiseType);
      setFinishing(draft.finishing);
      setRentalPeriod(draft.rentalPeriod);
      setMoveInDate(draft.moveInDate);
      setWhoLives(draft.whoLives);
      setPeopleCount(draft.peopleCount);
      setPets(draft.pets);
      setPetDetails(draft.petDetails);
      setPaymentMethod(draft.paymentMethod);
      setContract(draft.contract);
      setContractComment(draft.contractComment);
      setContractStatus(draft.contractStatus);
      setContractType(draft.contractType);
      setContractDate(draft.contractDate);
      setContractValidUntil(draft.contractValidUntil);
      setContractFile(draft.contractFile);
      setPreferences(draft.preferences);
      setNotes(draft.notes);
      setTags(draft.tags);
      setDocuments(draft.documents);
    }, saving || contractBusy || documentsBusy, onClose,
  );
  const reasonOptions = useMemo(() => {
    const opts = reasonsFor(completed, category);
    if (reason && !opts.includes(reason)) return [...opts, reason];
    return opts;
  }, [completed, category, reason]);

  const tagOptions = availableClientTags(type);
  const contractTypes = contractTypeOptions(category, type);

  const toggleTag = (tag: string) => {
    setTags(prev => (prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]));
  };

  const toggleCommunicationsClient = (opt: string) => {
    setCommunications(prev => {
      const list = prev ? prev.split(", ") : [];
      return (list.includes(opt) ? list.filter(x => x !== opt) : [...list, opt]).join(", ");
    });
  };

  useEffect(() => {
    getReference("districts").then(d => { if (d.length) setDistrictOptions(d); });
    getReference("residential_complexes").then(c => { if (c.length) setJkOptions(c); });
  }, []);

  const digits = (v: string) => parseInt(v.replace(/[^\d]/g, ""), 10) || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || contractBusy || documentsBusy) return;
    const missing = [!name.trim() && "имя клиента", !type && "тип недвижимости"].filter(Boolean);
    if (missing.length) { setFormError("Заполните: " + missing.join(", ")); return; }
    // ТЗ §5: причина обязательна для Приостановлен / Закрыт без сделки
    if (needsReason(completed) && !reason) {
      setFormError("Укажите причину: без неё сохранить статус «" + completed + "» нельзя");
      return;
    }
    if (needsReason(completed) && reason === "Другое" && !statusComment.trim()) {
      setFormError("Для причины «Другое» заполните комментарий");
      return;
    }
    if (needsResumeDate(completed) && !resumeDate) {
      setFormError("Укажите дату повторного контакта");
      return;
    }
    setFormError("");
    const amountMin = amountFrom.trim() ? digits(amountFrom) : null;
    const amount = amountTo.trim() ? digits(amountTo) : (amountMin ?? 0);
    const aMin = areaMin.trim() ? digits(areaMin) : null;
    const aMax = areaMax.trim() ? digits(areaMax) : null;
    const payload: ClientFormData = {
      // Основное
      type, date: fromDateInputValue(date), name, phone, broker, completed,
      // Что ищет клиент
      district: districts.join(", "),
      jk: jks.join(", "),
      address, rooms,
      area: type === "Земля" ? area : (areaMin || areaMax ? String(areaMin || areaMax) : area),
      area_min: type === "Земля" ? null : aMin,
      area_max: type === "Земля" ? null : aMax,
      amount, amount_min: amountMin,
      furniture: furniture.join(", "),
      // Условия
      rental_period: rentalPeriod,
      move_in_date: apartmentRental ? fromDateInputValue(moveInDate) : (client?.move_in_date || ""),
      who_lives: apartmentRental ? whoLives : (client?.who_lives || ""),
      people_count: apartmentRental ? parseInt(peopleCount) || 1 : (client?.people_count || 1),
      pets: apartmentRental ? pets : (client?.pets || ""),
      pet_details: apartmentRental ? (pets === "Есть" ? petDetails.trim() : "") : (client?.pet_details || ""),
      payment_method: paymentMethod,
      // Договор
      contract,
      source,
      contract_comment: contractComment,
      contract_status: contractStatus,
      contract_type: contractTypes.includes(contractType) ? contractType : "",
      contract_date: fromDateInputValue(contractDate),
      contract_valid_until: fromDateInputValue(contractValidUntil),
      contract_file: contractFile.length ? JSON.stringify(contractFile[0]) : "",
      // Дополнительно
      notes,
      documents: JSON.stringify(documents),
      preferences, tags: JSON.stringify(tags.filter(tag => tagOptions.includes(tag))),
      premise_type: premiseType.join(", "), finishing: finishing.join(", "),
      reason: needsReason(completed) ? reason : "",
      status_comment: needsReason(completed) ? statusComment : "",
      resume_date: needsResumeDate(completed) ? resumeDate : "",
    };
    if (type === "Земля") {
      payload.area_unit = areaUnit;
      payload.plot_type = plotType;
      payload.purpose = purpose;
      payload.communications = communications;
      payload.access = access;
      payload.plot_shape = plotShape;
      payload.relief = relief;
      payload.restrictions = restrictions;
    }
    setSaving(true);
    try {
      await onSave(payload);
      clear();
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Ошибка сохранения");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) dismiss(); }}>
      <div className="bg-card sm:rounded-2xl shadow-xl w-full max-w-7xl max-h-[100dvh] sm:max-h-[92dvh] flex flex-col border" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 sm:px-6 border-b shrink-0 bg-card sm:rounded-t-2xl z-10">
          <h2 className="text-lg font-semibold tracking-tight">{client ? "Редактировать клиента" : "Новый клиент"}</h2>
          <Button variant="ghost" size="icon" onClick={dismiss}><X className="w-4 h-4" /></Button>
        </div>
        {dialogs}
        <form id="client-form" onSubmit={handleSubmit} className="min-h-0 flex-1 overflow-y-auto bg-gray-50/50 p-3 sm:p-4">
          <div className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
            <div className="contents lg:block lg:space-y-3">
          <FormBlock title="Основное" className="order-1">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Тип недвижимости *</label>
              <Select label="Не указано" value={type} onChange={setType} options={["Земля", "Дом", "Помещение", "Квартира"]} />
            </div>
            <div><label className="text-xs text-gray-500 mb-1 block">Дата обращения</label><DatePicker aria-label="Дата обращения" value={date} onChange={setDate} /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Имя *</label><Input aria-required="true" aria-invalid={!!formError && !name.trim()} value={name} onChange={e => setName(e.target.value)} placeholder="Фамилия Имя" className="text-sm" /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Телефон</label><PhoneInput value={phone} onChange={setPhone} /></div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Источник обращения</label>
              <PickerSelect aria-label="Источник обращения" value={source} onChange={setSource}>
                <SelectOption value="">Не указано</SelectOption>
                {withLegacy(CLIENT_SOURCE_OPTIONS, normalizeClientSource(client?.source)).map(option => (
                  <SelectOption key={option} value={option}>{option}</SelectOption>
                ))}
              </PickerSelect>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Брокер</label>
              <Combobox value={broker} onChange={setBroker} options={brokerNames} placeholder={brokerNames.length ? "Выберите сотрудника" : "Нет сотрудников — введите имя"} />
            </div>
            <div className={needsReason(completed) ? undefined : "sm:col-span-2"}>
              <label className="text-xs text-gray-500 mb-1 block">Статус</label>
              <PickerSelect aria-label="Статус клиента" value={completed} onChange={v => {
                if (v === completed) return;
                setCompleted(v);
                setReason("");
                setStatusComment("");
                setResumeDate("");
                setFormError("");
              }}>
                {client && <SelectOption value="">Без статуса</SelectOption>}
                {CLIENT_FUNNEL_STATUSES.filter(s => !client || s !== DEAL_DONE_STATUS || client.completed === DEAL_DONE_STATUS)
                  .map(s => <SelectOption key={s} value={s}>{s}</SelectOption>)}
              </PickerSelect>
              {!client && completed === DEAL_DONE_STATUS && (
                <p className="mt-1 text-xs text-muted-foreground">
                  После добавления клиента откроется оформление сделки. До подтверждения сохранится статус «Сделка в процессе».
                </p>
              )}
            </div>
            {needsReason(completed) && (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Причина *</label>
                <Select label="Выберите причину" value={reason} onChange={setReason} options={reasonOptions} />
              </div>
            )}
            {needsReason(completed) && reason === "Другое" && (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Комментарий *</label>
                <Input value={statusComment} onChange={e => setStatusComment(e.target.value)} placeholder="Уточните причину" className="text-sm" />
              </div>
            )}
            {needsResumeDate(completed) && (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Дата повторного контакта *</label>
                <DatePicker aria-label="Дата следующего контакта" value={resumeDate} onChange={setResumeDate} placeholder="Выберите дату" />
                <p className="text-[11px] text-gray-400 mt-1">CRM создаст задачу на эту дату автоматически</p>
              </div>
            )}
          </FormBlock>
          <FormBlock title={isArenda ? "Условия аренды" : "Условия покупки"} className="order-3">
            {isArenda && type !== "Земля" && (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Срок аренды</label>
                <Select label="Не указано" value={rentalPeriod} onChange={setRentalPeriod} options={withLegacy(RENTAL_PERIOD_OPTIONS, rentalPeriod)} />
              </div>
            )}
            <div><label className="text-xs text-gray-500 mb-1 block">Способ оплаты</label><Select label="Не указано" value={paymentMethod} onChange={setPaymentMethod} options={withLegacy(PAYMENT_OPTIONS, paymentMethod)} /></div>
            {apartmentRental && <>
            <div><label className="text-xs text-gray-500 mb-1 block">Дата заезда</label><DatePicker aria-label="Дата заезда" value={moveInDate} onChange={setMoveInDate} /></div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Кто будет проживать</label>
              <Select label="Не указано" value={whoLives} onChange={setWhoLives} options={withLegacy(WHO_LIVES_OPTIONS, whoLives)} />
            </div>
            <div><label className="text-xs text-gray-500 mb-1 block">Количество человек</label><Input value={peopleCount} onChange={e => setPeopleCount(e.target.value)} type="number" placeholder="1" className="text-sm" /></div>
            <div className={isArenda && type !== "Земля" ? "sm:col-span-2" : undefined}>
              <label className="text-xs text-gray-500 mb-1 block">Животные</label>
              <Select label="Не указано" value={pets} onChange={setPets} options={withLegacy(PETS_OPTIONS, pets)} />
            </div>
            {pets === "Есть" && <div><label className="text-xs text-gray-500 mb-1 block">Какое животное</label><Input value={petDetails} onChange={event => setPetDetails(event.target.value)} placeholder="Например, кошка" /></div>}
            </>}
          </FormBlock>
          <FormBlock title="Договор с клиентом" className="order-4">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Статус договора</label>
              <Select label="Не указано" value={contractStatus} onChange={setContractStatus} options={CONTRACT_STATUS_OPTIONS} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Вид договора</label>
              <Select label="Не указано" value={contractTypes.includes(contractType) ? contractType : ""} onChange={setContractType} options={contractTypes} />
            </div>
            <div><label className="text-xs text-gray-500 mb-1 block">Номер договора</label><Input value={contract} onChange={e => setContract(e.target.value)} placeholder="№ договора" className="text-sm" /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Дата подписания</label><DatePicker aria-label="Дата подписания договора" value={contractDate} onChange={setContractDate} /></div>
            <div><label className="text-xs text-gray-500 mb-1 block">Срок действия (до)</label><DatePicker aria-label="Срок действия договора" value={contractValidUntil} onChange={setContractValidUntil} /></div>
            <label className="block text-xs text-gray-500">Комментарий к договору
              <Input className="mt-1" value={contractComment} onChange={e => setContractComment(e.target.value)} />
            </label>
            <div className="sm:col-span-2">
              <FileUploader title="Файл договора" onUploadStateChange={setContractBusy} files={contractFile} onChange={setContractFile} multiple={false} />
            </div>
          </FormBlock>
            </div>
            <div className="contents lg:block lg:space-y-3">
          <FormBlock title="Что ищет клиент" className="order-2">
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Район (можно несколько)</label>
              <MultiCombobox value={districts} onChange={setDistricts} options={districtOptions} placeholder="Добавить район" />
            </div>
            {type !== "Земля" && (
              <div className="sm:col-span-2">
                <label className="text-xs text-gray-500 mb-1 block">Жилой комплекс (можно несколько)</label>
                <MultiCombobox value={jks} onChange={setJks} options={jkOptions} placeholder="Добавить жилой комплекс" />
              </div>
            )}
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Предпочтительный адрес / улица</label>
              <AddressAutocomplete value={address} onChange={setAddress} placeholder="г. Шымкент, ул., дом, кв." />
            </div>
            {type !== "Земля" && <div><label className="text-xs text-gray-500 mb-1 block">Кол-во комнат</label><Input value={rooms} onChange={e => setRooms(e.target.value)} placeholder="Кол-во комнат" className="text-sm" /></div>}
            {type === "Земля" ? (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Площадь</label>
                <div className="flex gap-2">
                  <Input value={area} onChange={e => setArea(e.target.value)} type="number" placeholder="10" className="text-sm" />
                  <PickerSelect aria-label="Площадь" value={areaUnit} onChange={setAreaUnit} className="w-auto shrink-0">
                    <SelectOption value="сот">Сотки</SelectOption>
                    <SelectOption value="га">Гектары</SelectOption>
                  </PickerSelect>
                </div>
              </div>
            ) : (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Площадь, м² (от — до)</label>
                <div className="flex items-center gap-2">
                  <Input value={areaMin} onChange={e => setAreaMin(e.target.value)} type="number" placeholder="от" className="text-sm" />
                  <span className="text-xs text-gray-400">—</span>
                  <Input value={areaMax} onChange={e => setAreaMax(e.target.value)} type="number" placeholder="до" className="text-sm" />
                </div>
              </div>
            )}
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Бюджет, ₸{isArenda ? "/мес" : ""} (от — до)</label>
              <div className="flex items-center gap-2">
                <Input value={amountFrom} onChange={e => setAmountFrom(formatNumber(e.target.value.replace(/[^\d]/g, "")))} placeholder="от" className="text-sm" />
                <span className="text-xs text-gray-400">—</span>
                <Input value={amountTo} onChange={e => setAmountTo(formatNumber(e.target.value.replace(/[^\d]/g, "")))} placeholder="до" className="text-sm" />
              </div>
              <p className="text-[11px] text-gray-400 mt-1">Если названа одна максимальная сумма — заполните только «до»</p>
            </div>
            {type !== "Земля" && (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Меблировка</label>
                <MultiChoice label="Меблировка" options={FURNITURE_OPTIONS} value={furniture} onChange={setFurniture} />
              </div>
            )}
            {type === "Помещение" || type === "Помещения" ? (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Тип помещения</label>
                <MultiChoice label="Тип помещения" options={PREMISE_TYPES} value={premiseType} onChange={setPremiseType} />
              </div>
            ) : null}
            {type !== "Земля" && (
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Отделка</label>
                <MultiChoice label="Отделка" options={FINISHING_TYPES} value={finishing} onChange={setFinishing} />
              </div>
            )}
            {type === "Земля" && (
              <>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Участок под</label>
                  <Select label="Не указано" value={plotType} onChange={setPlotType} options={["Бизнес", "ИЖС"]} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Назначение</label>
                  <Select label="Не указано" value={purpose} onChange={setPurpose} options={["ИЖС", "Коммерция", "Производство"]} />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-xs text-gray-500 mb-1 block">Коммуникации</label>
                  <div className="flex flex-wrap gap-1.5">
                    {["Свет", "Вода", "Газ", "Интернет"].map(opt => {
                      const checked = (communications || "").split(", ").includes(opt);
                      return (
                        <label key={opt} className={"flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer select-none transition-colors " + (checked ? "bg-blue-50 border-blue-300 text-blue-700" : "bg-white border-gray-200 text-gray-600")}>
                          <input type="checkbox" checked={checked} onChange={() => toggleCommunicationsClient(opt)} className="accent-blue-600 w-3.5 h-3.5" />
                          {opt}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Подъездные пути</label>
                  <Select label="Не указано" value={access} onChange={setAccess} options={["Вдоль дороги", "Внутри"]} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Форма участка</label>
                  <Select label="Не указано" value={plotShape} onChange={setPlotShape} options={["Ровный", "Прямоугольный", "Нестандартная форма"]} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Рельеф</label>
                  <Select label="Не указано" value={relief} onChange={setRelief} options={["Ровный", "Есть холмы"]} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Ограничения</label>
                  <Select label="Не указано" value={restrictions} onChange={setRestrictions} options={["Делимый", "Неделимый"]} />
                </div>
              </>
            )}
          </FormBlock>
          <FormBlock title="Дополнительно" className="order-5">
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Теги</label>
              <div className="flex flex-wrap gap-1.5">
                {tagOptions.map(tag => {
                  const checked = tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={"px-2.5 py-1.5 rounded-lg border text-xs transition-colors " + (checked ? "bg-blue-600 border-blue-600 text-white" : "bg-white border-gray-200 text-gray-600 hover:border-blue-300")}
>
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Предпочтения — что важно при подборе</label>
              <textarea value={preferences} onChange={e => setPreferences(e.target.value)} placeholder="Этаж, вид из окна, школа рядом..." rows={2} className="w-full rounded-lg border px-3 py-2 text-sm resize-y" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Заметки — внутренняя информация брокера</label>
              <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Дополнительная информация..." rows={2} className="w-full rounded-lg border px-3 py-2 text-sm resize-y" />
            </div>
            <div className="sm:col-span-2">
              <FileUploader title="Документы" onUploadStateChange={setDocumentsBusy} files={documents} onChange={setDocuments} />
            </div>
          </FormBlock>
            </div>
          </div>
        </form>
        <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 px-4 py-3 sm:px-6 border-t bg-card">
          {formError && <p role="alert" className="mr-auto rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
          <Button variant="outline" type="button" onClick={cancel} className="px-6">Отмена</Button>
          <Button type="submit" disabled={saving || contractBusy || documentsBusy} form="client-form" variant="blue" className="px-8">
            {client ? "Сохранить" : completed === DEAL_DONE_STATUS ? "Добавить и оформить сделку" : "Добавить"}
          </Button>
        </div>
      </div>
    </div>
  );
}
