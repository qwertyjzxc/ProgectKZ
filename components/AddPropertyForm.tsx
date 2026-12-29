"use client";
import { useFormDraft } from "./useFormDraft";
import { Select, SelectOption } from "@/components/ui/select";
import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Combobox from "@/components/Combobox";
import PhoneInput from "@/components/PhoneInput";
import ConfirmDialog from "@/components/ConfirmDialog";
import { propertyPhotoUrls, propertyPhotoImageProps } from "@/lib/property-photos";
import { uploadPropertyPhotoFiles } from "@/lib/property-photo-client";
import PropertyPhotoViewer from "@/components/PropertyPhotoViewer";
import { getReference } from "@/lib/ref-cache";
import { SHYMKENT_DISTRICTS } from "@/lib/shymkent";
import type { ActivityEntry } from "@/lib/activity";
import { getInitials } from "@/lib/client-types";
import { useProfile } from "@/lib/profile-context";
import Image from "next/image";
import { ImagePlus, Loader2, CheckCircle, AlertCircle, History, Trash2, X, Maximize2 } from "lucide-react";
import MoneyInput from "@/components/MoneyInput";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import RecordPicker from "@/components/RecordPicker";
import { OwnerEditor } from "@/components/dashboard/OwnersWorkspace";
import { ownerListLink } from "@/lib/notify-links";
import { propertyDisplayTitle } from "@/lib/property-title";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";

function formatDateTime(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

import { PAYMENT_OPTIONS, RENT_PAYMENT_OPTIONS } from "@/lib/client-preferences";

export interface Property {
  id: string;
  title?: string;
  price?: number;
  rental_price?: number | null;
  rooms?: number | null;
  address?: string;
  district?: string;
  city?: string;
  building_type?: string;
  complex_name?: string;
  year_built?: number | null;
  area?: number | null;
  area_unit?: string | null;
  bathroom?: string;
  plot_shape?: string | null; relief?: string | null; restrictions?: string | null;
  ceiling_height?: number | null;
  description?: string;
  status?: string;
  image_url?: string;
  image_urls?: string[];
  property_type?: string;
  contract_number?: string;
  payment_method?: string;
  contacts?: string;
  deal_type?: string;
  video_url?: string;
  documents?: string;
  broker_id?: number | null;
  crm_owner_id?: number | null;
  crm_owner_table?: string | null;
}

export default function AddPropertyForm({ property, onSuccess, onClose }: { property?: Property; onSuccess?: () => void; onClose?: () => void }) {
  const isEdit = !!property;
  const [price, setPrice] = useState(property?.price ? String(property.price) : "");
  const [rentalPrice, setRentalPrice] = useState(property?.rental_price ? String(property.rental_price) : "");
  const [propType, setPropType] = useState(property?.property_type || "");
  const [rooms, setRooms] = useState(property?.rooms ? String(property.rooms) : "");
  const [address, setAddress] = useState(property?.address || "");
  const [district, setDistrict] = useState(property?.district || "");
  const [districtOptions, setDistrictOptions] = useState<string[]>(SHYMKENT_DISTRICTS);
  const [city, setCity] = useState(property?.city || "");
  const [bType, setBType] = useState(property?.building_type || "");
  const [complex, setComplex] = useState(property?.complex_name || "");
  const [year, setYear] = useState(property?.year_built ? String(property.year_built) : "");
  const [area, setArea] = useState(property?.area ? String(property.area) : "");
  const [areaUnit, setAreaUnit] = useState(property?.area_unit || (property?.id ? "м²" : "сот"));
  const [bath, setBath] = useState(property?.bathroom || "");
  const [plotShape, setPlotShape] = useState(property?.plot_shape || "");
  const [relief, setRelief] = useState(property?.relief || "");
  const [restrictions, setRestrictions] = useState(property?.restrictions || "");
  const [ceil, setCeil] = useState(property?.ceiling_height ? String(property.ceiling_height) : "");
  const [contractNumber, setContractNumber] = useState(property?.contract_number || "");
  const [paymentMethod, setPaymentMethod] = useState(property?.payment_method || "");
  const [contacts, setContacts] = useState(property?.contacts || "");
  const [desc, setDesc] = useState(property?.description || "");
  const [direction, setDirection] = useState(property?.deal_type || "");
  const changeDirection = (value: string) => {
    if (direction === "arenda" && value === "both") { setRentalPrice(price); setPrice(""); }
    if (direction === "both" && value === "arenda") setPrice(rentalPrice);
    if (value === "arenda" && !RENT_PAYMENT_OPTIONS.includes(paymentMethod)) setPaymentMethod("");
    setDirection(value);
  };
  const occupied = property?.status === "Сдано";
  const [video, setVideo] = useState(property?.video_url || "");
  const [brokerId, setBrokerId] = useState(property?.broker_id ? String(property.broker_id) : "");
  const [owner, setOwner] = useState<{ id: number; name: string } | null>(null);
  const [ownerPicker, setOwnerPicker] = useState(false);
  const [ownerEditor, setOwnerEditor] = useState(false);
  const [documents, setDocuments] = useState<AttachmentFile[]>(() => {
    try {
      const value = JSON.parse(property?.documents || "[]");
      return Array.isArray(value) ? value : [];
    } catch { return []; }
  });
  const [uploadingDocuments, setUploadingDocuments] = useState(false);
  const [propStatus, setPropStatus] = useState(property?.status || "Активно");
  const [photos, setPhotos] = useState<Array<{ url: string; file?: File }>>(() =>
    propertyPhotoUrls(property?.image_url, property?.image_urls).map(url => ({ url }))
  );
  const [removePhoto, setRemovePhoto] = useState<string | null>(null);
  const [viewPhotoIndex, setViewPhotoIndex] = useState<number | null>(null);
  const objectUrls = useRef(new Set<string>());
  useEffect(() => {
    const urls = objectUrls.current;
    return () => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); };
  }, []);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<"idle"|"success"|"error">("idle");
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [photoProgress, setPhotoProgress] = useState("");
  const btnText = loading ? photoProgress || "Сохранение..." : isEdit ? "Сохранить" : "Добавить";
  // Способ оплаты: старое значение из свободного ввода показываем, чтобы не пропадало
  const saleLand = propType === "Участок" && (direction === "pokupka" || direction === "both");
  const showRooms = propType !== "Участок" && propType !== "Помещение";
  const paymentOptions = direction === "arenda" ? RENT_PAYMENT_OPTIONS : paymentMethod && !PAYMENT_OPTIONS.includes(paymentMethod) ? [...PAYMENT_OPTIONS, paymentMethod] : PAYMENT_OPTIONS;

  // Как в клиентах: справочник районов Шымкента (локальный список + обновления из референсов)
  useEffect(() => {
    getReference("districts").then(d => { if (d.length) setDistrictOptions(d); });
  }, []);

  // Журнал действий объекта (как в карточках клиентов и собственников)
  const { currentProfile, allProfiles } = useProfile();
  const { dismiss, clear, cancel, dialogs } = useFormDraft(
    !property && currentProfile ? "property:" + currentProfile.id : null,
    { price, rentalPrice, propType, rooms, address, district, city,
      bType, complex, year, area, areaUnit, bath, ceil, plotShape, relief, restrictions,
      contractNumber, paymentMethod, contacts, desc, direction, video, brokerId,
      owner, documents, propStatus, photos },
    draft => {
      setPrice(draft.price);
      setRentalPrice(draft.rentalPrice);
      setPropType(draft.propType);
      setRooms(draft.rooms);
      setAddress(draft.address);
      setDistrict(draft.district);
      setCity(draft.city);
      setBType(draft.bType);
      setComplex(draft.complex);
      setYear(draft.year);
      setArea(draft.area);
      setAreaUnit(draft.areaUnit);
      setBath(draft.bath);
      setCeil(draft.ceil);
      setPlotShape(draft.plotShape ?? "");
      setRelief(draft.relief ?? "");
      setRestrictions(draft.restrictions ?? "");
      setContractNumber(draft.contractNumber);
      setPaymentMethod(draft.paymentMethod);
      setContacts(draft.contacts);
      setDesc(draft.desc);
      setDirection(draft.direction);
      setVideo(draft.video);
      setBrokerId(draft.brokerId);
      setOwner(draft.owner);
      setDocuments(draft.documents);
      setPropStatus(draft.propStatus);
      setPhotos(draft.photos.map(photo => {
        if (!photo.file) return photo;
        const url = URL.createObjectURL(photo.file);
        objectUrls.current.add(url);
        return { url, file: photo.file };
      }));
    }, loading || uploadingDocuments, onClose,
  );
  const isAdmin = currentProfile?.role === "admin";
  const propertyId = property?.id || "";
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(!!propertyId);
  const [deleteTarget, setDeleteTarget] = useState<ActivityEntry | null>(null);

  const loadActivity = useCallback(() => {
    if (!propertyId) return;
    fetch("/api/activity?client_table=properties&client_id=" + propertyId)
      .then(res => res.json())
      .then(data => { if (Array.isArray(data)) setActivity(data); })
      .catch(() => {})
      .finally(() => setActivityLoading(false));
  }, [propertyId]);

  useEffect(() => { loadActivity(); }, [loadActivity]);

  const handleDeleteActivity = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch("/api/activity/" + deleteTarget.id, { method: "DELETE" });
      if (!res.ok) throw new Error("Ошибка удаления");
      setActivity(prev => prev.filter(a => a.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch {
      // ignore
    }
  };

  const addFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const added = Array.from(e.currentTarget.files ?? [], file => {
      const url = URL.createObjectURL(file);
      objectUrls.current.add(url);
      return { file, url };
    });
    e.currentTarget.value = "";
    setPhotos(previous => [...previous, ...added]);
  };

  const confirmRemovePhoto = () => {
    if (!removePhoto) return;
    if (objectUrls.current.delete(removePhoto)) URL.revokeObjectURL(removePhoto);
    setPhotos(previous => previous.filter(photo => photo.url !== removePhoto));
    setRemovePhoto(null);
  };

  const [confirmStatus, setConfirmStatus] = useState(false);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || uploadingDocuments) return;
    const missing = [(!price.trim() || Number(price) <= 0) && (direction === "both" ? "цену продажи" : "цену"), direction === "both" && (!rentalPrice.trim() || Number(rentalPrice) <= 0) && "стоимость аренды"].filter(Boolean);
    if (missing.length) { setStatus("error"); setMsg("Заполните: " + missing.join(", ")); return; }
    if (isEdit && property?.status && property.status !== propStatus) { setConfirmStatus(true); return; }
    void saveProperty();
  };
  const saveProperty = async () => {
    setLoading(true); setStatus("idle");
    const fd = new FormData();
    fd.append("price",price);fd.append("property_type",propType);fd.append("rooms", showRooms ? rooms : "");
    if (saleLand) {
      fd.append("plot_shape", plotShape);
      fd.append("relief", relief);
      fd.append("restrictions", restrictions);
    }
    fd.append("address",address);fd.append("district",district);fd.append("city",city);fd.append("building_type",bType);
    fd.append("complex_name",complex);fd.append("year_built",year);fd.append("area",area);
    fd.append("bathroom",bath);fd.append("ceiling_height",ceil);fd.append("description",desc);fd.append("status",propStatus);
    fd.append("contract_number",contractNumber);fd.append("payment_method",paymentMethod);fd.append("contacts",contacts);
    fd.append("deal_type", direction);
    if (direction === "both") fd.append("rental_price", rentalPrice);
    fd.append("area_unit", propType === "Участок" ? areaUnit : "м²");
    if (propertyId) fd.append("previous_status", property?.status || "");
    fd.append("video_url", video.trim());
    fd.append("documents", JSON.stringify(documents));
    if (isAdmin) fd.append("broker_id", brokerId);
    if (owner) fd.append("owner_id", String(owner.id));
    const keptUrls = new Set(photos.map(photo => photo.url));
    for (const url of propertyPhotoUrls(property?.image_url, property?.image_urls)) {
      if (!keptUrls.has(url)) fd.append("removed_images", url);
    }
    const files = photos.flatMap(photo => photo.file ? [photo.file] : []);
    const url = isEdit ? `/api/properties/${property.id}` : "/api/properties";
    try {
      if (files.length) setPhotoProgress(`Фото: 0 / ${files.length}`);
      const uploaded = await uploadPropertyPhotoFiles(files, count => setPhotoProgress(`Фото: ${count} / ${files.length}`));
      for (const path of uploaded.paths) fd.append("photo_paths", path);
      setPhotoProgress("");
      const res = await fetch(url, { method: isEdit ? "PUT" : "POST", body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok && data?.error) await uploaded.discard();
      if (res.ok) { clear(); setStatus("success"); setMsg(isEdit ? "Обновлено!" : "Добавлено!"); if (!isEdit) { setPrice(""); setPropType(""); setRooms(""); setAddress(""); setDistrict(""); setCity(""); setBType(""); setComplex(""); setYear(""); setArea(""); setBath(""); setCeil(""); setContractNumber(""); setPaymentMethod(""); setContacts(""); setDesc(""); objectUrls.current.forEach(url => URL.revokeObjectURL(url)); objectUrls.current.clear(); setPhotos([]); if (fileRef.current) fileRef.current.value = ""; } onSuccess?.(); }
      else { setStatus("error"); setMsg(data?.error || (res.status === 413 ? "Фотографии слишком большие. Выберите более лёгкие файлы." : "Не удалось сохранить объект.")); }
    } catch (error) { setStatus("error"); setMsg(error instanceof Error ? error.message : "Сетевая ошибка"); }
    finally { setPhotoProgress(""); setLoading(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
    <div role="dialog" aria-modal="true" aria-label={isEdit ? "Редактировать объект" : "Добавить объект"} className="w-full max-w-6xl max-h-[100dvh] sm:max-h-[92dvh] overflow-y-auto bg-card sm:rounded-2xl shadow-xl">
      {dialogs}
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b bg-card px-4 py-3">
        <div><h2 className="text-xl font-semibold tracking-tight text-gray-900">{isEdit ? "Редактировать объект" : "Добавить объект"}</h2>
          {isEdit && property && <p className="mt-1 text-sm text-gray-500">{propertyDisplayTitle(property)}</p>}
        </div>
        {onClose && <Button variant="ghost" size="icon" onClick={dismiss} disabled={loading || uploadingDocuments} aria-label="Закрыть форму"><X className="size-5" /></Button>}
      </header>
      {isEdit && (
        <details className="border-b bg-gray-50/80">
          <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-gray-700">
            <History className="mr-1 inline size-4" /> Журнал действий {activityLoading ? "…" : "(" + activity.length + ")"}
          </summary>
          <div className="max-h-[32dvh] space-y-3 overflow-y-auto border-t p-3">
            {activityLoading ? (
              <div className="text-sm text-gray-400 flex items-center gap-2 py-2"><Loader2 className="w-4 h-4 animate-spin" />Загрузка...</div>
            ) : activity.length === 0 ? (
              <p className="text-sm text-gray-400 py-2">{isEdit ? "Действий пока нет" : "Записи появятся после создания объекта"}</p>
            ) : (
              activity.map(a => (
                <div key={a.id} className="flex items-start gap-2.5 group">
                  <div className="w-6 h-6 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-[10px] font-bold shrink-0">{getInitials(a.actor_name)}</div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-gray-800 leading-relaxed">
                      <span className="font-medium">{a.actor_name || "Сотрудник"}</span>{" "}{a.message}
                      {isAdmin && (
                        <button
                          onClick={() => setDeleteTarget(a)}
                          title="Удалить"
                          className="ml-1 p-0.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors align-middle opacity-0 group-hover:opacity-100"
  >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </p>
                    {a.changes && a.changes.length> 0 && (
                      <div className="mt-1 space-y-0.5 rounded bg-white border border-gray-100 px-2 py-1.5">
                        {a.changes.map(ch => (
                          <p key={ch.field} className="text-[11px] text-gray-500 flex flex-wrap items-baseline gap-x-1">
                            <span className="text-gray-400">{ch.label}:</span>
                            <span className="text-gray-400 line-through">{ch.oldValue}</span>
                            <span>→</span>
                            <span className="font-medium text-gray-700">{ch.newValue}</span>
                          </p>
                        ))}
                      </div>
                    )}
                    <p className="text-[11px] text-gray-400 mt-0.5">{formatDateTime(a.created_at)}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </details>
      )}
      <form onSubmit={submit} className="@container min-w-0 bg-gray-50/50 p-3 space-y-3">
        <div className="grid items-start gap-3 @min-[52rem]:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <section className="rounded-xl border bg-card p-3 space-y-2">
              <h3 className="text-base font-semibold">Собственник</h3>
              {property?.crm_owner_id ? (
                <LinkedRecordLink className="text-sm text-blue-700 hover:underline" href={ownerListLink("owners", property.crm_owner_id)}>Открыть связанного собственника</LinkedRecordLink>
              ) : <>
                {owner && <p className="text-sm font-medium">{owner.name}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setOwnerPicker(value => !value)}>{owner ? "Изменить выбор" : "Выбрать собственника"}</Button>
                  <Button size="sm" variant="blue" onClick={() => { setOwnerEditor(true); setOwnerPicker(false); }}>Создать собственника</Button>
                </div>
                {ownerPicker && <RecordPicker endpoint="/api/owners?section=property-owner"
                  categories={[{ value: "owners", label: "Собственники", placeholder: "Имя, телефон или адрес" }]}
                  categoryLabel="Собственники" busy={loading} confirmLabel="Выбрать"
                  onConfirm={record => { setOwner({ id: Number(record.id), name: record.title }); setOwnerPicker(false); }}
                  onCancel={() => setOwnerPicker(false)} />}
              </>}
            </section>
            <section className="rounded-xl border bg-card p-3 space-y-2">
              <h3 className="text-base font-semibold">Основные данные</h3>
              <div className="grid grid-cols-1 @min-[28rem]:grid-cols-2 gap-x-3 gap-y-2">
                <div><label className="text-xs text-gray-500 mb-1 block">Тип объекта</label><Select aria-label="Тип объекта" value={propType} onChange={setPropType}><SelectOption value="">Не выбрано</SelectOption><SelectOption>Квартира</SelectOption><SelectOption>Дом</SelectOption><SelectOption>Помещение</SelectOption><SelectOption>Участок</SelectOption></Select></div>
                <label className="space-y-1 text-xs text-gray-600">Направление сделки
              <Select aria-label="Направление сделки" value={direction} onChange={changeDirection} disabled={occupied}>
                <SelectOption value="">Не указано</SelectOption><SelectOption value="arenda">Аренда</SelectOption><SelectOption value="pokupka">Продажа</SelectOption><SelectOption value="both">Аренда и продажа</SelectOption>
              </Select>
            </label>
                <div><label className="text-xs text-gray-500 mb-1 block">{direction === "both" ? "Цена продажи, ₸ *" : direction === "arenda" ? "Аренда, ₸/мес *" : "Цена, ₸ *"}</label><MoneyInput value={price} onChange={setPrice} placeholder={direction === "arenda" ? "250 000" : "25 000 000"} /></div>
                {direction === "both" && <div><label className="text-xs text-gray-500 mb-1 block">Аренда, ₸/мес *</label><MoneyInput value={rentalPrice} onChange={setRentalPrice} placeholder="250 000" /></div>}
                <div><label className="text-xs text-gray-500 mb-1 block">Статус</label><Select aria-label="Статус" value={propStatus} onChange={next =>setPropStatus(next)} disabled={occupied}><SelectOption>Активно</SelectOption><SelectOption>Продано</SelectOption><SelectOption>Сдано</SelectOption><SelectOption>Неактивно</SelectOption></Select></div>
                {occupied && <p className="@min-[28rem]:col-span-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Объект сдан. Чтобы изменить статус или направление, нажмите «Объект освободился» в карточке.</p>}
              </div>
            </section>
            <section className="rounded-xl border bg-card p-3 space-y-2">
              <h3 className="text-base font-semibold">Рабочие данные</h3>
              <div className="grid grid-cols-1 @min-[28rem]:grid-cols-2 gap-x-3 gap-y-2">
                <div><label className="text-xs text-gray-500 mb-1 block">Номер договора</label><Input value={contractNumber} onChange={e=>setContractNumber(e.target.value)} placeholder="Д-0001" className="text-sm" /></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Способ оплаты</label><Select aria-label="Способ оплаты" value={paymentMethod} onChange={next =>setPaymentMethod(next)}><SelectOption value="">Не указано</SelectOption>{paymentOptions.map(o=><SelectOption key={o}>{o}</SelectOption>)}</Select></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Контакты</label><PhoneInput value={contacts} onChange={setContacts} /></div>
                {isAdmin && <label className="space-y-1 text-xs text-gray-600">Ответственный за объект
            <Select aria-label="Ответственный за объект" value={brokerId} onChange={setBrokerId}>
              <SelectOption value="">Не назначен</SelectOption>
              {allProfiles.filter(p => p.is_active).map(p => <SelectOption key={p.id} value={p.id}>
                {[p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || p.username}
              </SelectOption>)}
            </Select>
          </label>}
              </div>
              <p className="text-xs text-gray-500">Номер договора, способ оплаты и контакты доступны сотрудникам в CRM.</p>
            </section>
          </div>
          <div className="min-w-0 space-y-3">
            <section className="rounded-xl border bg-card p-3 space-y-2">
              <h3 className="text-base font-semibold">Расположение и характеристики</h3>
              <div className="grid grid-cols-1 @min-[28rem]:grid-cols-2 gap-x-3 gap-y-2">
                <div className="@min-[28rem]:col-span-2"><label className="text-xs text-gray-500 mb-1 block">Адрес</label><Input value={address} onChange={e=>setAddress(e.target.value)} placeholder="ул. Абая, 42" className="text-sm" /></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Город</label><Input value={city} onChange={e=>setCity(e.target.value)} placeholder="Шымкент" className="text-sm" /></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Район</label><Combobox value={district} onChange={setDistrict} options={districtOptions} placeholder="Выберите район Шымкента" /></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Жилой комплекс</label><Input value={complex} onChange={e=>setComplex(e.target.value)} placeholder="ЖК Комфорт" className="text-sm" /></div>
                {showRooms && <div>
                  <label className="text-xs text-gray-500 mb-1 block">Кол-во комнат</label>
                  <Select aria-label="Кол-во комнат" value={rooms} onChange={setRooms}>
                    <SelectOption value="">Не выбрано</SelectOption>
                    {Array.from(new Set([...Array.from({ length: 20 }, (_, i) => String(i + 1)), rooms].filter(Boolean))).map(n => <SelectOption key={n}>{n}</SelectOption>)}
                  </Select>
                </div>}
                {saleLand && ([
                  ["Форма участка", plotShape, setPlotShape, ["Ровный", "Прямоугольный", "Нестандартная форма"]],
                  ["Рельеф", relief, setRelief, ["Ровный", "Есть холмы"]],
                  ["Ограничения", restrictions, setRestrictions, ["Делимый", "Неделимый"]],
                ] as const).map(([label, value, change, options]) => (
                  <div key={label}>
                    <label className="text-xs text-gray-500 mb-1 block">{label}</label>
                    <Select aria-label={label} value={value} onChange={change}>
                      <SelectOption value="">Не выбрано</SelectOption>
                      {options.map(option => <SelectOption key={option}>{option}</SelectOption>)}
                    </Select>
                  </div>
                ))}
                <div className="space-y-1">
              <label htmlFor="property-area" className="block text-xs text-gray-500">Площадь</label>
              <div className="flex items-center gap-2">
                <Input id="property-area" value={area} onChange={e => setArea(e.target.value)} type="number" step="any" min="0" className="text-sm" />
                {propType === "Участок" ? <Select aria-label="Единица площади" value={areaUnit} onChange={setAreaUnit}>
                  <SelectOption>м²</SelectOption><SelectOption>сот</SelectOption><SelectOption>га</SelectOption>
                </Select> : <span className="text-sm text-muted-foreground">м²</span>}
              </div>
            </div>
                <div><label className="text-xs text-gray-500 mb-1 block">Тип дома</label><Select aria-label="Тип дома" value={bType} onChange={next =>setBType(next)}><SelectOption value="">Не выбрано</SelectOption><SelectOption>Кирпичный</SelectOption><SelectOption>Монолитный</SelectOption><SelectOption>Панельный</SelectOption></Select></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Год постройки</label><Input value={year} onChange={e=>setYear(e.target.value)} type="number" placeholder="2020" className="text-sm" /></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Санузел</label><Select aria-label="Санузел" value={bath} onChange={next =>setBath(next)}><SelectOption value="">Не выбрано</SelectOption><SelectOption>Совмещённый</SelectOption><SelectOption>Раздельный</SelectOption></Select></div>
                <div><label className="text-xs text-gray-500 mb-1 block">Высота потолков, м</label><Input value={ceil} onChange={e=>setCeil(e.target.value)} type="number" step="0.1" placeholder="2.7" className="text-sm" /></div>
              </div>
            </section>
            <section className="rounded-xl border bg-card p-3">
              <div><label className="text-xs text-gray-500 mb-1 block">Описание</label><textarea value={desc} onChange={e=>setDesc(e.target.value)} rows={3} placeholder="Описание..." className="w-full rounded-lg border px-3 py-2 text-sm resize-y" /></div>
            </section>
          </div>
        </div>
        <section className="rounded-xl border bg-card p-3 space-y-2">
          <h3 className="text-base font-semibold">Фото, видео и документы</h3>
          <div className="grid items-start gap-3 @min-[48rem]:grid-cols-2">
          <div>
        <label className="text-xs text-gray-500 mb-2 block">Фото</label>
        <div className="flex flex-wrap gap-3">
          {photos.map(({ url }, index) => (
            <div key={url} className="relative h-20 w-20 overflow-hidden rounded-xl border">
              <button type="button" onClick={() => setViewPhotoIndex(index)} aria-label={`Открыть фото ${index + 1} на весь экран`}
                className="block h-full w-full cursor-zoom-in focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500">
                <Image width={80} height={80} unoptimized src={propertyPhotoImageProps(url, "thumb").src} alt={`Фото ${index + 1}`} className="h-full w-full object-cover" />
                <span className="absolute bottom-1 left-1 rounded bg-black/60 p-1 text-white"><Maximize2 className="size-4" /></span>
              </button>
              <button type="button" disabled={loading} onClick={() => setRemovePhoto(url)}
                aria-label={`Удалить фото ${index + 1}`}
                className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-red-600 text-xs text-white">✕</button>
            </div>
          ))}
          <label className="flex flex-col items-center justify-center w-20 h-20 border-2 border-dashed border-gray-300 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-blue-50 transition-colors shrink-0"><ImagePlus className="w-6 h-6 text-gray-400" /><span className="text-xs text-gray-400 mt-1">{photos.length === 0 ? "Добавить" : "Ещё"}</span><input ref={fileRef} type="file" accept="image/*" multiple disabled={loading} onChange={addFiles} className="hidden" /></label>
        </div>
        <p className="text-xs text-gray-400 mt-2">JPG, PNG, WebP. Можно несколько</p>
      </div>
          <div className="min-w-0 space-y-3">
          <label className="block space-y-1 text-xs text-gray-600">Ссылка на видео
          <Input type="url" value={video} onChange={e => setVideo(e.target.value)} />
        </label>
          <FileUploader unlinkOnly title="Документы объекта" files={documents} onChange={setDocuments} onUploadStateChange={setUploadingDocuments} />
          </div>
          </div>
        </section>
      {status==="success"&&<div className="flex items-center gap-2 bg-green-50 text-green-700 px-4 py-2 rounded-lg text-sm"><CheckCircle className="w-4 h-4"/>{msg}</div>}
      <footer className="sticky bottom-0 z-10 -mx-3 -mb-3 flex flex-wrap items-center justify-end gap-2 border-t bg-card p-3 sm:px-5">
        {status === "error" && <div role="alert" className="mr-auto flex w-full items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="size-4 shrink-0"/>{msg}</div>}
        {onClose && <Button variant="outline" disabled={loading || uploadingDocuments} onClick={cancel}>Отмена</Button>}
        <Button type="submit" variant="blue" disabled={loading || uploadingDocuments} className="gap-2">{loading && <Loader2 className="size-4 animate-spin"/>}{btnText}</Button>
      </footer>
      </form>
      {ownerEditor && <OwnerEditor owner={null} onClose={() => setOwnerEditor(false)}
        onSaved={created => { setOwner({ id: created.id, name: created.name }); setOwnerEditor(false); }} />}

      {viewPhotoIndex !== null && <PropertyPhotoViewer images={photos.map(photo => photo.url)}
        initialIndex={viewPhotoIndex} onClose={() => setViewPhotoIndex(null)} />}
      <ConfirmDialog open={confirmStatus} title="Изменить статус объекта?"
        message={`Статус изменится с «${property?.status}» на «${propStatus}».`}
        hint="Это влияет на доступность объекта и его отображение в каталоге." confirmLabel="Изменить статус"
        onCancel={() => setConfirmStatus(false)} onConfirm={() => { setConfirmStatus(false); void saveProperty(); }} />
      <ConfirmDialog
        open={removePhoto !== null}
        title="Удалить фотографию?"
        message={isEdit ? "Фото исчезнет из карточки после сохранения." : "Фото будет убрано из формы."}
        onConfirm={confirmRemovePhoto}
        onCancel={() => setRemovePhoto(null)}
      />
      <ConfirmDialog
        open={!!deleteTarget}
        title="Удаление записи"
        message={deleteTarget ? "Удалить действие из журнала для этого объекта?" : ""}
        hint="Запись будет удалена без возможности восстановления."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleDeleteActivity}
        onCancel={() => setDeleteTarget(null)}
 />
    </div>
    </div>
  );
}
