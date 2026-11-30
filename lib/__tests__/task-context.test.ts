import { describe, expect, it } from "vitest";
import { parseTaskContext, taskContextLabel, taskContextOf } from "../task-context";

describe("task context", () => {
  it("distinguishes entities with the same numeric ID and keeps UUID property references", () => {
    const owner = parseTaskContext("owners", 7);
    const deal = parseTaskContext("deals_kvartiry", 7);
    expect(owner).not.toEqual(deal);
    expect(owner && taskContextLabel(owner)).toBe("Собственник");
    expect(deal && taskContextLabel(deal)).toBe("Сделка");
    expect(parseTaskContext("properties", "7")).toBeNull();
    expect(parseTaskContext("properties", "2de29ac4-588e-46cb-8de1-73ae6aad1753")?.table).toBe("properties");
  });

  it("keeps existing client references and prioritizes a typed context when present", () => {
    const legacy = { client_table: "clients_prodaja", client_id: 9 };
    expect(taskContextOf(legacy)).toEqual({ table: "clients_prodaja", id: "9" });
    expect(taskContextOf({ ...legacy, entity_table: "owners", entity_id: "2" })).toEqual({ table: "owners", id: "2" });
    expect(parseTaskContext("profiles", "2")).toBeNull();
    expect(parseTaskContext("owners", "9007199254740992")).toBeNull();
  });
});
