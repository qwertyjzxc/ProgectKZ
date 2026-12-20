import { describe, expect, it } from "vitest";
import { parseLinkedCard, taskContextHref } from "@/lib/linked-card";

describe("linked CRM cards", () => {
  it("recognizes all supported internal record links", () => {
    expect(parseLinkedCard("/tasks?view=42&entity_table=clients_arenda&entity_id=5")).toEqual({ kind: "task", id: "42" });
    expect(parseLinkedCard("/clients/sell?cat=premises&view=8")).toEqual({ kind: "client", id: "8", category: "prodaja" });
    expect(parseLinkedCard("/dashboard/owners?cat=doma&view=4")).toEqual({ kind: "owner", id: "4", legacyCategory: "doma" });
    expect(parseLinkedCard("/deals?category=pokupka&type=pomescheniya&view=7")).toEqual({ kind: "deal", id: "7", dealType: "pomescheniya" });
    expect(parseLinkedCard("/dashboard/ours?view=12345678-1234-1234-1234-123456789abc")).toEqual({ kind: "property", id: "12345678-1234-1234-1234-123456789abc" });
    expect(parseLinkedCard("/dashboard/krisha?object=123456")).toEqual({ kind: "krisha", id: "123456" });
  });

  it("leaves list pages, invalid ids and external links as ordinary links", () => {
    for (const href of ["/tasks", "/clients?cat=apartments", "/tasks?view=abc", "/deals?type=bad&view=1", "https://krisha.kz/a/show/123", "//example.com/tasks?view=1"]) expect(parseLinkedCard(href)).toBeNull();
  });

  it("routes a task's linked record back to the corresponding card", () => {
    expect(parseLinkedCard(taskContextHref({ table: "clients_arenda", id: "2" }))).toEqual({ kind: "client", id: "2", category: "arenda" });
    expect(parseLinkedCard(taskContextHref({ table: "deals_zemlya", id: "9" }))).toEqual({ kind: "deal", id: "9", dealType: "zemlya" });
  });
});
