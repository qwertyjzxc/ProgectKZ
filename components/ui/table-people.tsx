import { formatPhone, phoneToWa } from "@/components/PhoneInput";
import { getInitials } from "@/lib/client-types";
import PartnerBadge from "@/components/PartnerBadge";

function avatarPalette(name: string): string {
  const palettes = [
    "bg-blue-100 text-blue-700",
    "bg-purple-100 text-purple-700",
    "bg-teal-100 text-teal-700",
    "bg-amber-100 text-amber-700",
  ];
  const code = ((name || " ").trim().charAt(0).toUpperCase().charCodeAt(0)) || 0;
  return palettes[code % 4];
}

export function TableWhatsApp({ phone, masked = false }: { phone?: string | null; masked?: boolean }) {
  const icon = (<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>);
  const base = "inline-flex size-8 items-center justify-center rounded-full";
  return phone && !masked ? (
    <a href={"https://wa.me/" + phoneToWa(phone)} target="_blank" rel="noopener noreferrer"
      className={base + " bg-green-50 text-green-600 transition-colors hover:bg-green-100"} title="Написать в WhatsApp" aria-label="Написать в WhatsApp">
      {icon}
    </a>
  ) : <span aria-hidden="true" className={base + " bg-gray-50 text-gray-300"}>{icon}</span>;
}

export function TableContact({ name, phone, masked = false, clientKey }: { clientKey?: string; name?: string | null; phone?: string | null; masked?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-2.5">
      <span aria-hidden="true" className={"flex size-[34px] shrink-0 items-center justify-center rounded-full text-xs font-semibold " + avatarPalette(name || "")}>
        {getInitials(name || "")}
      </span>
      <div className="min-w-0 text-left">
        <div className="truncate text-sm font-medium text-gray-900" title={name || undefined}>{name || "—"}</div>
        <div className="whitespace-nowrap text-xs tabular-nums text-gray-400">{masked ? "Скрыт" : phone ? formatPhone(phone) : "—"}</div>
        <PartnerBadge phone={masked ? undefined : phone} clientKey={clientKey} />
      </div>
    </div>
  );
}

export function TableBroker({ name }: { name?: string | null }) {
  return name ? (
    <span className="inline-flex max-w-full items-center gap-1.5 text-gray-600" title={name}>
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full border border-gray-200 bg-gray-100 text-[9px] font-semibold text-gray-500">{getInitials(name)}</span>
      <span className="truncate text-[13px]">{name}</span>
    </span>
  ) : <span className="text-gray-400">—</span>;
}
