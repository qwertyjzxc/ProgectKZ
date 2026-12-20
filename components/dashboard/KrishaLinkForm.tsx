"use client";

import { useId, useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseKrishaListingLink } from "@/lib/krisha-links";

export default function KrishaLinkForm({ onAdd, buttonLabel, disabled = false, autoFocus = false, clearOnSubmit = true, onAddToClient }: {
  onAdd: (url: string) => void | Promise<void>;
  onAddToClient?: (url: string) => void | Promise<void>;
  buttonLabel: string;
  disabled?: boolean;
  autoFocus?: boolean;
  clearOnSubmit?: boolean;
}) {
  const inputId = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  return (
    <form className="space-y-2" onSubmit={async event => {
      event.preventDefault();
      if (saving || disabled) return;
      const link = parseKrishaListingLink(value);
      if (!link) {
        setError("Вставьте ссылку вида krisha.kz/a/show/123456.");
        return;
      }
      setError("");
      setSaving(true);
      try {
        const client = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "client";
        if (client && onAddToClient) await onAddToClient(link.url);
        else { await onAdd(link.url); if (clearOnSubmit) setValue(""); }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Не удалось добавить объявление");
      } finally {
        setSaving(false);
      }
    }}>
      <label htmlFor={inputId} className="block text-sm font-medium text-foreground">Ссылка на объявление Krisha.kz</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id={inputId} type="text" inputMode="url" autoComplete="off" autoFocus={autoFocus} aria-required="true" maxLength={2048}
          value={value} onChange={event => { setValue(event.target.value); setError(""); }}
          placeholder="https://krisha.kz/a/show/…" disabled={disabled || saving}
          aria-invalid={!!error} aria-describedby={error ? inputId + "-error" : undefined} />
        <Button type="submit" variant="blue" disabled={disabled || saving} className="shrink-0">
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
          {buttonLabel}
        </Button>
      </div>
      {onAddToClient && <Button type="submit" name="client" variant="outline" disabled={disabled || saving}>Добавить сразу клиенту</Button>}
      {error && <p id={inputId + "-error"} role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
