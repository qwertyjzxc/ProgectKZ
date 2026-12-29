"use client";

import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import PhoneInput from "@/components/PhoneInput";
import { useEscapeKey } from "@/lib/use-escape";
import { CLIENT_SOURCE_OPTIONS, normalizeClientSource } from "@/lib/client-source";
import { partnerPhone, type Partner, type PartnerFields } from "@/lib/partners";
import { type Client } from "@/lib/client-types";

type Props = {
  origin?: { client: Client; table: string };
  partner?: Partner;
  onClose: () => void;
  onSaved: (partner: Partner) => void;
};

export default function PartnerEditor({ origin, partner, onClose, onSaved }: Props) {
  const initial = partner ?? origin?.client;
  const readOnly = partner?.can_edit === false;
  const [values, setValues] = useState<PartnerFields>(() => ({
    name: initial?.name ?? "", phone: origin?.client.phone_masked ? "" : initial?.phone ?? "",
    source: normalizeClientSource(initial?.source), city: initial?.city ?? "",
    partner_type: partner?.partner_type ?? "", terms: partner?.terms ?? "", notes: partner?.notes ?? "",
  }));
  const id = useId();
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() { if (!saving.current) onClose(); }
  useEscapeKey(close);
  function change(field: keyof PartnerFields, value: string) {
    setValues(current => ({ ...current, [field]: value }));
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly || saving.current) return;
    if (!values.name.trim() || !values.partner_type.trim() || !partnerPhone(values.phone)) {
      setError("Заполните имя, тип партнёра и полный номер телефона");
      return;
    }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/partners", {
        method: partner ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, id: partner?.id, client_table: origin?.table, client_id: origin?.client.id }),
      });
      const result = await response.json();
      if (!response.ok) return setError(result.error || "Не удалось сохранить партнёра");
      window.dispatchEvent(new Event("partners-changed"));
      onSaved(result);
    } catch { setError("Проверьте соединение и повторите сохранение"); }
    finally { saving.current = false; setBusy(false); }
  }
  return createPortal(
    <div className="fixed inset-0 z-[90] grid place-items-center bg-black/40 p-3" onMouseDown={e => {
      e.stopPropagation();
      if (e.target === e.currentTarget) close();
    }}>
      <form role="dialog" aria-modal="true" aria-labelledby={id} onSubmit={save}
        className="w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-xl border bg-card shadow-lg">
        <h2 className="border-b px-5 py-4 text-lg font-semibold" id={id}>{partner ? "Карточка партнёра" : origin ? "Сделать партнёром" : "Добавить партнёра"}</h2>
        <fieldset disabled={busy || readOnly} className="grid gap-3 p-5 text-xs text-muted-foreground sm:grid-cols-2 [&_input]:text-foreground [&_label]:grid [&_label]:gap-1">
          <label className="sm:col-span-2">Имя / Название компании *
            <Input required autoFocus maxLength={250} value={values.name} onChange={e => change("name", e.target.value)} />
          </label>
          <label>Тип партнёра *
            <Input required maxLength={150} value={values.partner_type} onChange={e => change("partner_type", e.target.value)} />
          </label>
          <div className="space-y-1"><p>Телефон *</p><PhoneInput value={values.phone} onChange={v => change("phone", v)} /></div>
          <label>Источник обращения
            <Input list={id + "-sources"} maxLength={250} value={values.source} onChange={e => change("source", e.target.value)} />
            <datalist id={id + "-sources"}>{CLIENT_SOURCE_OPTIONS.map(option => <option key={option} value={option} />)}</datalist>
          </label>
          <label>Город<Input maxLength={150} value={values.city} onChange={e => change("city", e.target.value)} /></label>
          {(["terms", "notes"] as const).map(field => (
            <label key={field} className="sm:col-span-2">{field === "terms" ? "Условия сотрудничества" : "Заметки"}
              <textarea rows={3} maxLength={5000} className="rounded-lg border bg-transparent p-2 text-sm text-foreground" value={values[field]} onChange={e => change(field, e.target.value)} />
            </label>
          ))}
          {error && <p role="alert" className="text-sm text-red-600 sm:col-span-2">{error}</p>}
        </fieldset>
        <div className="flex justify-end gap-2 border-t px-5 py-3">
          <Button variant="outline" onClick={close} disabled={busy}>{readOnly ? "Закрыть" : "Отмена"}</Button>
          {!readOnly && <Button variant="blue" type="submit" disabled={busy}>{busy ? "Сохранение…" : "Сохранить"}</Button>}
        </div>
      </form>
    </div>, document.body,
  );
}
