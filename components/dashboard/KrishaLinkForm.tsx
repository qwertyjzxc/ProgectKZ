"use client";

import { useId, useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseKrishaListingLink } from "@/lib/krisha-links";
import { safeKrishaImage } from "@/lib/krisha-preview-image";
import { KRISHA_PROP_TYPES } from "@/lib/krisha-filters";
import KrishaPhoto from "./KrishaPhoto";

type Preview = Record<string, string>;

function pastedDetails(html: string, text: string): Preview {
  // Template contents stay inert. Only copy public listing fields into the form.
  const template = document.createElement("template");
  if (html.length < 3_000_000) template.innerHTML = html;
  const page = template.content;
  const read = (selector: string) => page.querySelector(selector)?.textContent?.trim() || "";
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const title = read("h1") || lines.find(line => /комнат|м²|соток/i.test(line) && /квартир|помещени|участок|дом/i.test(line)) || "";
  const price = read(".offer__price, [itemprop=price]") || lines.find(line => /\d[\d\s]*₸/.test(line)) || "";
  const image = Array.from(page.querySelectorAll("img")).map(img =>
    safeKrishaImage(img.getAttribute("data-src") || img.getAttribute("src"))
  ).find(url => url && !/logo|avatar|icon|banner|\.svg/i.test(url)) || "";
  const summary = title + " " + price;
  const type = KRISHA_PROP_TYPES.find(type => title.toLowerCase().includes(type.toLowerCase().replace(/[ае]$/, "")));
  return {
    title: title.slice(0, 300), image,
    price: price.match(/\d[\d \u00a0\u202f]*(?=₸|〒|тг|тенге|$)/i)?.[0].replace(/\s/g, "") || "",
    deal_type: /аренд|сдам|в месяц|\/мес|посуточ/i.test(summary) ? "Аренда" : /продаж|продам/i.test(summary) ? "Продажа" : "",
    prop_type: type || "",
    rooms: title.match(/(\d+)[ -]*комн/i)?.[1] || "",
    area: title.match(/\d+(?:[.,]\d+)?\s*(?:м²|м2|сот|га)/i)?.[0] || "",
    floor: title.match(/\d+\/\d+(?=\s*эт)/i)?.[0] || "",
    address: read(".offer__location-title, [itemprop=streetAddress]").slice(0, 300),
  };
}

export default function KrishaLinkForm({ onAdd, buttonLabel, disabled = false, autoFocus = false, clearOnSubmit = true, onAddToClient }: {
  onAdd: (url: string, preview?: Preview) => void | Promise<void>;
  onAddToClient?: (url: string, preview?: Preview) => void | Promise<void>;
  buttonLabel: string;
  disabled?: boolean;
  autoFocus?: boolean;
  clearOnSubmit?: boolean;
}) {
  const inputId = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<Preview>({});
  const [expanded, setExpanded] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewNote, setPreviewNote] = useState("");
  async function loadPreview() {
    const link = parseKrishaListingLink(value);
    if (!link || loadingPreview) return;
    setLoadingPreview(true);
    setPreviewNote("");
    setError("");
    try {
      const response = await fetch("/api/krisha/preview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: link.url }),
      });
      const data = await response.json();
      if (!response.ok || !data.preview) {
        setPreviewNote(data.error || "Превью недоступно. Можно сохранить ссылку.");
        return;
      }
      setPreview(previous => ({ ...data.preview, ...previous }));
      setExpanded(true);
      setPreviewNote("Проверьте данные объявления перед сохранением.");
    } catch {
      setPreviewNote("Не удалось загрузить превью. Можно сохранить ссылку.");
    } finally {
      setLoadingPreview(false);
    }
  }
  function update(key: string, next: string) {
    setPreview(previous => ({ ...previous, [key]: next }));
  }

  return (
    <form className="space-y-2" onSubmit={async event => {
      event.preventDefault();
      if (saving || disabled || loadingPreview) return;
      const link = parseKrishaListingLink(value);
      if (!link) {
        setError("Вставьте ссылку вида krisha.kz/a/show/123456.");
        return;
      }
      if (preview.image && !safeKrishaImage(preview.image)) {
        setError("Укажите адрес фотографии с Krisha.kz или очистите поле фото.");
        return;
      }
      setError("");
      setSaving(true);
      try {
        const client = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "client";
        const details = Object.values(preview).some(Boolean) ? preview : undefined;
        if (client && onAddToClient) await onAddToClient(link.url, details);
        else {
          await onAdd(link.url, details);
          if (clearOnSubmit) {
            setValue("");
            setPreview({});
            setExpanded(false);
            setPreviewNote("");
          }
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Не удалось добавить объявление");
      } finally {
        setSaving(false);
      }
    }}>
      <label htmlFor={inputId} className="block text-sm font-medium text-foreground">Ссылка на объявление Krisha.kz</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id={inputId} type="text" inputMode="url" autoComplete="off" autoFocus={autoFocus} aria-required="true" maxLength={2048}
          value={value} onChange={event => {
            if (parseKrishaListingLink(value)?.id !== parseKrishaListingLink(event.target.value)?.id) setPreview({});
            setValue(event.target.value);
            setPreviewNote("");
            setError("");
          }}
          placeholder="https://krisha.kz/a/show/…" disabled={disabled || saving || loadingPreview}
          aria-invalid={!!error} aria-describedby={error ? inputId + "-error" : undefined} />
        <Button type="button" variant="outline" onClick={loadPreview}
          disabled={disabled || saving || loadingPreview || !parseKrishaListingLink(value)}>
          {loadingPreview ? <><Loader2 className="size-4 animate-spin" />Загружаем…</> : "Получить превью"}
        </Button>
      </div>
      {previewNote && <p role="status" className="text-sm text-muted-foreground">{previewNote}</p>}
      <button type="button" className="text-sm font-medium text-blue-700" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Свернуть характеристики" : "Добавить фото и характеристики"}
      </button>
      {expanded && <fieldset disabled={disabled || saving || loadingPreview} className="space-y-3 py-2">
        <KrishaPhoto url={preview.image} large />
        <p className="text-xs text-muted-foreground">Откройте объявление, нажмите Ctrl+A и Ctrl+C. Вставьте содержимое ниже и проверьте поля перед сохранением.</p>
        <Input aria-label="Вставить содержимое объявления" placeholder="Вставить объявление · Ctrl+V"
          onPaste={event => {
            event.preventDefault();
            const details = pastedDetails(event.clipboardData.getData("text/html"), event.clipboardData.getData("text/plain"));
            setPreview(previous => ({ ...previous, ...Object.fromEntries(Object.entries(details).filter(([, field]) => field)) }));
            setError(Object.values(details).some(Boolean) ? "" : "Не удалось распознать объявление. Заполните поля вручную.");
          }} />
        <div className="grid grid-cols-2 gap-2 text-xs">
          {Object.entries({ deal_type: ["Аренда", "Продажа"], prop_type: KRISHA_PROP_TYPES }).map(([key, options]) => (
            <label key={key}>{key === "deal_type" ? "Сделка" : "Тип объекта"}
              <select className="mt-1 h-8 w-full rounded-lg border bg-card px-2 text-sm" value={preview[key] || ""} onChange={e => update(key, e.target.value)}>
                <option value="">Выберите</option>
                {options.map(option => <option key={option}>{option}</option>)}
              </select>
            </label>
          ))}
          {Object.entries({ title: "Заголовок", price: "Цена, ₸", rooms: "Комнаты", area: "Площадь с единицей", floor: "Этаж", district: "Район", complex_name: "ЖК", address: "Адрес", image: "Адрес фото с Krisha.kz" }).map(([key, label]) => (
            <label key={key} className={["title","address","image"].includes(key) ? "col-span-2" : ""}>{label}
              <Input className="mt-1" value={preview[key] || ""} onChange={e => update(key, e.target.value)} />
            </label>
          ))}
        </div>
        {preview.description && <label className="block text-xs">Описание
          <textarea className="mt-1 block w-full rounded-lg border p-2 text-sm" rows={3} value={preview.description} onChange={e => update("description", e.target.value)} />
        </label>}
      </fieldset>}
      <div>
        <Button type="submit" variant="blue" disabled={disabled || saving || loadingPreview} className="shrink-0">
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
          {buttonLabel}
        </Button>
      </div>
      {onAddToClient && <Button type="submit" name="client" variant="outline" disabled={disabled || saving || loadingPreview}>Добавить сразу клиенту</Button>}
      {error && <p id={inputId + "-error"} role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
