"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPhone, phoneToWa } from "@/components/PhoneInput";
import type { Client } from "@/lib/client-types";

export function whatsAppNumber(phone?: string | null) {
  const number = phoneToWa(phone ?? "");
  return /^[1-9]\d{6,14}$/.test(number) && (!number.startsWith("7") || number.length === 11) ? number : "";
}

function chatUrl(number: string, message: string) {
  const url = new URL("https://wa.me/" + number);
  if (message) url.searchParams.set("text", message);
  return url.href;
}

export function openClientChat(number: string, message: string) {
  if (number) window.open(chatUrl(number, message), "_blank", "noopener,noreferrer");
}

type Recipient = Pick<Client, "id" | "phone" | "phone_masked" | "name" | "type"> & { section: string };

export default function WhatsAppRecipient({ title, message, onClose }: {
  title: string; message: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const [clients, setClients] = useState<Recipient[]>();
  const [error, setError] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const sections = await Promise.all(["arenda", "prodaja"].map(async category => {
          const params = new URLSearchParams({ search: search.trim(), limit: "15" });
          const response = await fetch("/api/clients/" + category + "?" + params, { signal: controller.signal });
          if (!response.ok) throw new Error();
          const { rows }: { rows: Client[] } = await response.json();
          return rows.map(client => ({
            ...client, section: category === "arenda" ? "Аренда" : "Покупка",
          }));
        }));
        if (!controller.signal.aborted) setClients(sections.flat());
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }, search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search]);

  return createPortal(
    <dialog ref={dialog} aria-label="Выберите клиента для WhatsApp"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
      onContextMenu={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-card text-foreground backdrop:bg-black/40">
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Выберите клиента для WhatsApp</h2>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть"><X /></Button>
        </div>
        <p className="text-sm text-muted-foreground">{title}</p>
        <Input autoFocus placeholder="Имя или телефон" aria-label="Поиск клиента" value={search}
          onChange={event => { setSearch(event.target.value); setClients(undefined); setError(false); }} />
        <div className="max-h-[50dvh] divide-y overflow-y-auto text-sm">
          {error ? <p role="alert">Не удалось загрузить клиентов. Повторите поиск.</p>
            : !clients ? <p role="status">Загрузка…</p>
            : !clients.length ? <p>Клиенты не найдены</p>
            : clients.map(client => {
              const number = client.phone_masked ? "" : whatsAppNumber(client.phone);
              return (
                <a key={client.section + client.id} href={number ? chatUrl(number, message) : undefined}
                  target="_blank" rel="noopener noreferrer" aria-disabled={!number}
                  className="block w-full px-2 py-3 text-left hover:bg-muted aria-disabled:opacity-60">
                  <span className="block font-medium">{client.name || "Без имени"}</span>
                  <span className="text-xs text-muted-foreground">
                    {[client.section, client.type, number ? formatPhone(client.phone) : "Номер недоступен"].filter(Boolean).join(" · ")}
                  </span>
                </a>
              );
            })}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
