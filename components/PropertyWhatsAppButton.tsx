"use client";

import { MessageCircle } from "lucide-react";
import { phoneToWa } from "@/components/PhoneInput";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";

export default function PropertyWhatsAppButton({ propertyId, title, price, rentalPrice, phone, compact = false }: {
  propertyId: string;
  title: string;
  price?: number | null;
  rentalPrice?: number | null;
  phone?: string | null;
  compact?: boolean;
}) {
  const number = phoneToWa(phone ?? "");
  const recipient = /^[1-9]\d{6,14}$/.test(number) ? number : "";

  return (
    <Button size={compact ? "icon-sm" : "sm"} variant={compact ? "ghost" : "blue"} aria-label="В WhatsApp" title="В WhatsApp" className={compact ? "text-green-600 hover:bg-green-50 hover:text-green-700" : undefined} onClick={event => {
      event.stopPropagation();
      const cardUrl = new URL("/p/" + encodeURIComponent(propertyId), window.location.origin);
      const message = [title, price ? formatMoney(price) : "", rentalPrice ? "Аренда " + formatMoney(rentalPrice) + "/мес" : "", cardUrl.href].filter(Boolean).join("\n");
      window.open("https://wa.me/" + recipient + "?text=" + encodeURIComponent(message), "_blank", "noopener,noreferrer");
    }}>
      <MessageCircle aria-hidden="true" />{!compact && "В WhatsApp"}
    </Button>
  );
}
