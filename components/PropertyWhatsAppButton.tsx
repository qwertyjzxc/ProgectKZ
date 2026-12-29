"use client";

import { MessageCircle } from "lucide-react";
import { useState } from "react";
import WhatsAppRecipient, { openClientChat, whatsAppNumber } from "@/components/WhatsAppRecipient";
import { krishaListingUrl } from "@/lib/krisha-links";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";

type PropertyRef = { propertyId: string; krishaId?: never } | { propertyId?: never; krishaId: number };

export default function PropertyWhatsAppButton({ propertyId, krishaId, title, price, rentalPrice, phone, allowRecipientChoice = false, compact = false }: PropertyRef & {
  title: string;
  price?: number | null;
  rentalPrice?: number | null;
  phone?: string | null;
  allowRecipientChoice?: boolean;
  compact?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const number = whatsAppNumber(phone);
  const unavailable = phone !== undefined && !number && !allowRecipientChoice;
  const label = unavailable ? "Номер клиента недоступен" : allowRecipientChoice ? "Отправить в WhatsApp" : "В WhatsApp";

  return (
    <>
      <Button type="button" disabled={unavailable} size={compact ? "icon-sm" : "sm"} variant={compact ? "ghost" : "blue"}
        aria-label={label} title={label} className={compact ? "relative size-9 cursor-pointer text-green-600 hover:bg-green-50 hover:text-green-700" : undefined}
        onClick={event => {
          event.stopPropagation();
          const url = krishaId !== undefined ? krishaListingUrl(krishaId)
            : new URL("/p/" + encodeURIComponent(propertyId), window.location.origin).href;
          const message = [title, price ? formatMoney(price) : "", rentalPrice ? "Аренда " + formatMoney(rentalPrice) + "/мес" : "", url].filter(Boolean).join("\n");
          if (number) openClientChat(number, message);
          else setDraft(message);
        }}>
        <MessageCircle aria-hidden="true" />{!compact && label}
      </Button>
      {draft && <WhatsAppRecipient title={title} message={draft} onClose={() => setDraft("")} />}
    </>
  );
}
