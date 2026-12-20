import { clientListLink, dealListLink, ownerListLink, propertyListLink } from "@/lib/notify-links";
import type { TaskContext } from "@/lib/task-context";

export type LinkedCardRef =
  | { kind: "task" | "krisha" | "property"; id: string }
  | { kind: "owner"; id: string; legacyCategory?: string }
  | { kind: "client"; id: string; category: "arenda" | "prodaja" }
  | { kind: "deal"; id: string; dealType: "kvartiry" | "pomescheniya" | "zemlya" };

function numericId(id: string | null): id is string {
  return !!id && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id));
}

export function parseLinkedCard(href: string): LinkedCardRef | null {
  if (!href.startsWith("/") || href.startsWith("//")) return null;
  let url: URL;
  try { url = new URL(href, "https://crm.invalid"); } catch { return null; }
  if (url.origin !== "https://crm.invalid") return null;
  const view = url.searchParams.get("view");
  if (url.pathname === "/dashboard/ours" && view && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(view)) return { kind: "property", id: view };
  if (url.pathname === "/dashboard/krisha") {
    const id = url.searchParams.get("object");
    return numericId(id) ? { kind: "krisha", id } : null;
  }
  if (!numericId(view)) return null;
  if (url.pathname === "/tasks") return { kind: "task", id: view };
  if (url.pathname === "/clients" || url.pathname === "/clients/sell") return { kind: "client", id: view, category: url.pathname === "/clients/sell" ? "prodaja" : "arenda" };
  if (url.pathname === "/dashboard/owners") {
    const legacyCategory = url.searchParams.get("cat");
    return { kind: "owner", id: view, ...(legacyCategory && ["kvartiry", "pomescheniya", "zemlya", "doma"].includes(legacyCategory) ? { legacyCategory } : {}) };
  }
  if (url.pathname === "/deals") {
    const type = url.searchParams.get("type");
    if (type === "kvartiry" || type === "pomescheniya" || type === "zemlya") return { kind: "deal", id: view, dealType: type };
  }
  return null;
}

export function taskContextHref(context: TaskContext) {
  const { table, id } = context;
  if (table === "properties") return propertyListLink(id);
  if (table === "objects") return "/dashboard/krisha?object=" + id;
  if (table === "owners") return ownerListLink("owners", Number(id));
  if (table === "clients_arenda" || table === "clients_prodaja") return clientListLink(table === "clients_prodaja" ? "prodaja" : "arenda", "", Number(id));
  return dealListLink(table.replace(/^deals_/, ""), "arenda", Number(id));
}
