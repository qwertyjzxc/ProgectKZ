import { describe, expect, it } from "vitest";
import { propertyDisplayTitle } from "@/lib/property-title";

describe("propertyDisplayTitle", () => {
  it("builds a heading from the transferred object details", () => {
    expect(propertyDisplayTitle({
      title: "Объект из сделки №42", origin_deal_id: 42, property_type: "Квартиры", rooms: 2, complex_name: "ЖК Комфорт",
    })).toBe("2-комнатная квартира · ЖК Комфорт");
    expect(propertyDisplayTitle({
      title: "42", origin_deal_id: 42, property_type: "Помещение", address: "Тауке хана, 5", complex_name: "БЦ Орда",
    })).toBe("Помещение · Тауке хана, 5");
  });

  it("uses the available type and area when no location was saved", () => {
    expect(propertyDisplayTitle({
      title: "№ 42", origin_deal_id: 42, origin_deal_table: "deals_zemlya", address: "42", area: 12, area_unit: "сот",
    })).toBe("Участок · 12 сот");
  });

  it("ignores old custom names and uses only the actual property data", () => {
    expect(propertyDisplayTitle({ title: "Студия у парка", property_type: "Квартира", rooms: 1, address: "Абая, 12" })).toBe("1-комнатная квартира · Абая, 12");
    expect(propertyDisplayTitle({ title: "42", property_type: "Помещение" })).toBe("Помещение");
    expect(propertyDisplayTitle({ title: "Объявление на Крыше", krisha_id: 123456 })).toBe("Krisha №123456");
  });
});
