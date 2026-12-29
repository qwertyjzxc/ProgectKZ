"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { openClientChat, whatsAppNumber } from "@/components/WhatsAppRecipient";
import { CLIENT_OBJECT_STATUS_LABELS } from "@/lib/client-objects";
import { krishaListingUrl } from "@/lib/krisha-links";
import { clientListLink, propertyListLink } from "@/lib/notify-links";
import { useMatchPreferences } from "@/lib/match-preferences";
import { useProfile } from "@/lib/profile-context";
import type { Match } from "@/lib/matches";

type RecordRef = { source: string; id: string };
type PanelProps = RecordRef & {
  initialOpen?: boolean;
  phone?: string | null;
  onAdded?: () => void;
};

function keyOf(item: RecordRef) {
  return item.source + ":" + item.id;
}

function hrefOf(item: Match) {
  if (item.source === "ours") return propertyListLink(item.id);
  if (item.source === "krisha") return "/dashboard/krisha?object=" + item.id;
  return clientListLink(item.source === "clients_arenda" ? "arenda" : "prodaja", item.clientType, Number(item.id));
}

async function addPair(client: RecordRef, object: RecordRef) {
  const response = await fetch("/api/client-objects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_table: client.source, client_id: Number(client.id), source: object.source,
      ...(object.source === "ours" ? { property_id: object.id } : { krisha_id: Number(object.id) }),
    }),
  });
  const data = await response.json();
  if (!response.ok && !data.duplicate) throw new Error(data.error || "Не удалось добавить вариант");
  return !data.duplicate;
}

function openWhatsApp(objects: Match[], recipient: string) {
  const message = objects.map(item => {
    const url = item.source === "krisha" ? krishaListingUrl(item.id)
      : new URL("/p/" + encodeURIComponent(item.id), window.location.origin).href;
    return item.title + "\n" + url;
  }).join("\n\n");
  openClientChat(recipient, message);
}

export default function MatchPanel(props: PanelProps) {
  const { currentProfile } = useProfile();
  const { threshold } = useMatchPreferences(currentProfile?.id);
  const [open, setOpen] = useState(!!props.initialOpen);
  const clients = !props.source.startsWith("clients_");
  return (
    <section className="min-w-0 rounded-xl border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 p-4 text-left text-sm font-semibold">
        {clients ? "Подходящие клиенты" : "Подходящие объекты"}
        <span className="text-xs font-medium text-blue-600">{open ? "Свернуть" : "Показать"}</span>
      </button>
      {open && <MatchResults key={keyOf(props) + ":" + threshold} {...props} threshold={threshold} />}
    </section>
  );
}

function MatchResults({ source, id, threshold, phone, onAdded }: PanelProps & { threshold: number }) {
  const [rows, setRows] = useState<Match[]>();
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Match[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const forClient = source.startsWith("clients_");
  const recipient = whatsAppNumber(phone);
  const [catalog, setCatalog] = useState("all");
  const [offset, setOffset] = useState(0);
  const cursor = useRef("");
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState({ total: 0, ownCount: 0, filteredTotal: 0 });
  const { total, ownCount, filteredTotal } = summary;
  const visible = rows ?? [];
  const selectedKeys = new Set(selected.map(keyOf));
  const chosen = visible.filter(row => selectedKeys.has(keyOf(row)) && row.status !== "rejected");
  const pending = chosen.filter(row => !row.status);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ source, id, minScore: String(threshold), catalog, offset: String(offset), limit: "30" });
    if (offset && cursor.current) query.set("cursor", cursor.current);
    fetch("/api/matches?" + query, { signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok || !Array.isArray(body.matches)) throw new Error(body.error || "Подбор недоступен");
        if (controller.signal.aborted) return;
        cursor.current = body.cursor || "";
        const page: Match[] = body.matches;
        const fresh = new Map(page.map(item => [keyOf(item), item]));
        setSummary({ total: body.total, ownCount: body.ownCount, filteredTotal: body.filteredTotal });
        setRows(previous => offset ? [...(previous ?? []).filter(item => !fresh.has(keyOf(item))), ...page] : page);
        setSelected(previous => previous.filter(item => offset || fresh.has(keyOf(item))).map(item => fresh.get(keyOf(item)) ?? item));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Не удалось загрузить совпадения");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [source, id, threshold, reload, offset, catalog]);

  function refresh() {
    setLoading(true);
    setOffset(0);
    setReload(value => value + 1);
  }

  async function addSelected() {
    setSaving(true);
    setNotice("");
    setError("");
    const added = new Set<string>();
    const failures: string[] = [];
    const record = { source, id };
    let next = 0;
    async function addPending() {
      while (next < pending.length) {
        const item = pending[next++];
        try {
          const created = forClient ? await addPair(record, item) : await addPair(item, record);
          if (created) added.add(keyOf(item));
          else failures.push(item.title + " уже в подборке");
        } catch (err) {
          failures.push(item.title + " · " + (err instanceof Error ? err.message : "Ошибка сохранения"));
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, addPending));
    setSaving(false);
    if (added.size) {
      setRows(previous => previous?.map(item => added.has(keyOf(item)) ? { ...item, status: "picked" as const } : item));
      setSelected(previous => forClient
        ? previous.map(item => added.has(keyOf(item)) ? { ...item, status: "picked" as const } : item)
        : previous.filter(item => !added.has(keyOf(item))));
      setNotice("Добавлено в подборки: " + added.size);
      onAdded?.();
    }
    if (failures.length) {
      setError(failures.join("; "));
      setSelected([]);
      refresh();
    }
  }

  return (
    <div className="space-y-3 px-4 pb-4 text-sm">
      {total > 0 && <p className="text-xs text-muted-foreground">Совпадений от {threshold}% · {total}</p>}
      {rows && total === 0 && <p className="text-sm text-muted-foreground">
        Совпадений от {threshold}% пока нет. {forClient ? "Уточните бюджет, район или площадь в запросе клиента." : "Проверьте тип объекта, направление сделки и цену."}
      </p>}
      {loading && !rows && <p role="status" className="text-muted-foreground">Подбираем варианты…</p>}
      {forClient && total > 0 && (
        <div className="flex flex-wrap gap-1">
          {[["all", "Все"], ["ours", "Наши объекты · " + ownCount], ["krisha", "Krisha.kz · " + (total - ownCount)]].map(([value, label]) => (
            <Button key={value} type="button" size="sm" variant={catalog === value ? "blue" : "outline"}
              aria-pressed={catalog === value} disabled={saving} onClick={() => {
                if (value === catalog) return;
                setCatalog(value);
                setSelected([]);
                setNotice("");
                setRows(undefined);
                setError("");
                refresh();
              }}>
              {label}
            </Button>
          ))}
        </div>
      )}
      {rows && total > 0 && visible.length === 0 && <p className="text-muted-foreground">В этом каталоге совпадений нет</p>}
      {visible.length > 0 && <div key={catalog} className="max-h-80 divide-y overflow-y-auto border-y">
        {visible.map(item => {
          const key = keyOf(item);
          const status = item.status && CLIENT_OBJECT_STATUS_LABELS.picked;
          return <div key={key} className="flex items-start gap-3 py-3 pr-1">
            <input type="checkbox" aria-label={"Выбрать " + item.title} checked={selectedKeys.has(key)}
              disabled={saving || (!!item.status && !forClient) || item.status === "rejected"}
              onChange={event => {
                const checked = event.target.checked;
                setSelected(prev => checked ? [...prev, item] : prev.filter(value => keyOf(value) !== key));
              }} className="mt-1 size-4 shrink-0 accent-blue-600" />
            <div className="min-w-0 flex-1 space-y-1 break-words">
              <LinkedRecordLink href={hrefOf(item)} onClosed={() => { setSelected([]); refresh(); }}
                className="font-medium text-blue-700 hover:underline">{item.title}</LinkedRecordLink>
              {forClient && item.status === "rejected" && (
                <p className="text-xs text-muted-foreground">Клиент ранее отказался от объекта. Массовая отправка отключена.</p>
              )}
              <p className="text-xs text-muted-foreground">{[forClient && (item.source === "ours" ? "Наши объекты" : "Krisha.kz"), item.details, !forClient && item.broker, status].filter(Boolean).join(" · ")}</p>
              {item.reasons.length > 0 && <p className="text-xs">{item.reasons.join(" · ")}</p>}
              {item.warnings.length > 0 && <p className="text-xs text-amber-700">{item.warnings.join(" · ")}</p>}
            </div>
            <strong className="tabular-nums">{item.score}%</strong>
          </div>;
        })}
        {offset + 30 < filteredTotal && <Button type="button" variant="ghost" className="w-full"
          disabled={loading || saving || !!error} onClick={() => { setLoading(true); setOffset(offset + 30); }}>
          {loading ? "Загрузка…" : "Показать ещё " + Math.min(30, filteredTotal - offset - 30)}
        </Button>}
      </div>}
      {error && <div role="alert" className="text-red-600">{error} <button type="button" className="underline" onClick={() => {
        setError("");
        refresh();
      }}>Обновить</button></div>}
      {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
      {chosen.length > 0 && <div className="flex flex-wrap gap-2">
        {pending.length > 0 && <Button type="button" size="sm" variant="blue" disabled={saving || loading} onClick={addSelected}>
          {saving ? "Добавляем…" : "В подборку (" + pending.length + ")"}
        </Button>}
        {forClient && !recipient && <span className="text-xs text-muted-foreground">Номер клиента недоступен для WhatsApp</span>}
        {forClient && recipient && <Button type="button" size="sm" variant="outline" disabled={saving || loading || pending.length > 0}
          title={pending.length ? "Сначала добавьте варианты в подборку" : "Открыть черновик сообщения"}
          onClick={() => openWhatsApp(chosen, recipient)}>
          В WhatsApp ({chosen.length})
        </Button>}
      </div>}
    </div>
  );
}
