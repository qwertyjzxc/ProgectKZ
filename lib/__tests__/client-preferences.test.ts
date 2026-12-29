import { describe, expect, it } from "vitest";
import { clientContractStatus, contractTypeOptions, isApartmentRental } from "../client-preferences";
import { activeClientStatus, availableClientTags, CLIENT_FUNNEL_STATUSES } from "../client-status";
import { todayRuAlmaty } from "../format";

describe("client preferences", () => {
  it("normalizes unspecified contract statuses without changing signed contracts", () => {
    for (const value of [undefined, "", "  ", "Не указан", "Не указано", "неподписан"]) {
      expect(clientContractStatus(value)).toBe("Не подписан");
    }
    expect(clientContractStatus("Подписан")).toBe("Подписан");
  });

  it("keeps a contract signed through its last day", () => {
    expect(clientContractStatus("Истёк", todayRuAlmaty())).toBe("Подписан");
    expect(clientContractStatus("Истек", "31.12.2099")).toBe("Подписан");
    expect(clientContractStatus("Истёк", "01.01.2000")).toBe("");
    expect(clientContractStatus("Расторгнут", "31.12.2099")).toBe("Расторгнут");
  });

  it("shows occupancy requirements only for apartment rentals", () => {
    expect(isApartmentRental("arenda", "Квартира")).toBe(true);
    expect(isApartmentRental("prodaja", "Квартира")).toBe(false);
    expect(isApartmentRental("arenda", "Помещение")).toBe(false);
  });

  it("restricts contract types and commercial tags", () => {
    expect(contractTypeOptions("prodaja", "Квартира")).toEqual(["Покупка", "Подбор"]);
    expect(contractTypeOptions("arenda", "Квартира")).not.toContain("Покупка");
    expect(availableClientTags("Помещение")).toContain("Партнёры");
    expect(availableClientTags("Помещение")).not.toContain("Инвестор");
    expect(availableClientTags("Квартира")).not.toContain("Ипотека");
  });

  it("maps old statuses to the current funnel", () => {
    expect(activeClientStatus("В процессе")).toBe("Сделка в процессе");
    for (const status of ["Варианты отправлены", "Просмотр", "Подготовка к сделке", "В процессе", "Заморожен"]) {
      expect(CLIENT_FUNNEL_STATUSES).not.toContain(status);
      expect(CLIENT_FUNNEL_STATUSES).toContain(activeClientStatus(status));
    }
  });
});
