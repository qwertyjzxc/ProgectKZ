import { describe, it, expect } from "vitest";
import { activityLine, compactMoney } from "../activity-sentence";

describe("compactMoney", () => {
  it("сокращает суммы", () => {
    expect(compactMoney("30 000 000")).toBe("30 млн");
    expect(compactMoney("34 500 000")).toBe("34,5 млн");
    expect(compactMoney("300 000")).toBe("300 тыс.");
    expect(compactMoney("—")).toBe("—");
  });
});

describe("activityLine", () => {
  const base = { id: 1, client_table: "clients_arenda", client_id: 7, client_name: "Инам", created_at: "2026-10-26T10:00:00Z" };
  it("изменение: кто → что → с чем", () => {
    const l = activityLine({
      ...base, action: "update", message: "Изменил: Бюджет", actor_name: "Артур Романов",
      changes: [{ field: "amount", label: "Бюджет", oldValue: "30 000 000", newValue: "34 000 000" }],
    });
    expect(l.headline).toBe("Артур Романов изменил клиента Инам");
    expect(l.details).toEqual(["Бюджет: 30 млн → 34 млн"]);
  });
  it("добавление объекта без исполнителя", () => {
    const l = activityLine({ ...base, client_table: "properties", client_id: "abc", client_name: "AP-0145", action: "create", message: "", actor_name: "" });
    expect(l.headline).toBe("Сотрудник добавил объект AP-0145");
    expect(l.details).toEqual([]);
  });
  it("быстрые события берут готовый текст", () => {
    const l = activityLine({ ...base, action: "event", message: "Отправлены объекты AP-0158", actor_name: "Нурсултан" });
    expect(l.headline).toBe("Нурсултан: Отправлены объекты AP-0158");
  });
});
