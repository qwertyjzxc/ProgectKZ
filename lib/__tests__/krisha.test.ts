import { describe, it, expect } from "vitest";
import { buildKrishaUrl, parseKrishaListings, parseKrishaDetails } from "../krisha";

describe("buildKrishaUrl", () => {
  it("цена, площадь, этаж, год, тип дома, продавец и «наши объявления»", () => {
    const u = buildKrishaUrl({
      dealType: "Аренда", propType: "Квартира", budgetFrom: "300000", budgetTo: "500000",
      areaFrom: "40", floorFrom: "2", yearFrom: "2015", buildingType: "Кирпичный",
      seller: "Собственник", owner: "10800559", district: "Абайский",
    }, 2);
    expect(u).toMatch(/^https:\/\/krisha\.kz\/arenda\/kvartiry\/10800559\/shymkent\/shymkent-abajskij\/\?/);
    const q = new URL(u).searchParams;
    expect(q.get("das[price][from]")).toBe("300000");
    expect(q.get("das[price][to]")).toBe("500000");
    expect(q.get("das[live.square][from]")).toBe("40");
    expect(q.get("das[flat.floor][from]")).toBe("2");
    expect(q.get("das[house.year][from]")).toBe("2015");
    expect(q.get("das[flat.building]")).toBe("1");
    expect(q.get("das[who]")).toBe("1");
    expect(q.get("page")).toBe("2");
  });
  it("пустые расширенные фильтры не добавляют параметров", () => {
    expect(buildKrishaUrl({ dealType: "Продажа", propType: "Квартира" })).toBe("https://krisha.kz/prodazha/kvartiry/shymkent/");
  });
});

describe("parseKrishaListings", () => {
  it("достаёт район и ЖК, если они есть в карточке", () => {
    const html = '<x class="a-card a-storage" data-product-id="123"><a class="a-card__title" >3-комнатная квартира · 85 м² · в 5/9 этаже</a><div class="a-card__price">45 000 000 &nbsp;〒</div><div class="a-card__subtitle">Абайский р-н, ул. Тестовая</div><div class="a-card__text-preview">Продаётся в ЖК Otau City, рядом школа</div><a href="/a/show/123"></a></x>';
    const [l] = parseKrishaListings(html, "Продажа", "Квартира");
    expect(l.krisha_id).toBe(123);
    expect(l.district).toBe("Абайский р-н");
    expect(l.complex_name).toBe("Otau City");
    expect(l.krisha_url).toBe("https://krisha.kz/a/show/123");
  });
  it("карточка без района/ЖК/даты не падает", () => {
    const [e] = parseKrishaListings('<x class="a-card a-storage" data-product-id="7"></x>', "Аренда", "Дом");
    expect([e.district, e.complex_name, e.listing_updated]).toEqual(["", "", ""]);
  });
});

describe("parseKrishaDetails", () => {
  it("пустая страница → пустые поля", () => {
    const d = parseKrishaDetails("<html></html>");
    expect(d.description).toBe("");
    expect(d.photos).toEqual([]);
  });
  it("описание, уникальные фото и дата публикации", () => {
    const d = parseKrishaDetails('<meta property="og:description" content="Хорошая квартира"><script>{"photos":["https:\\/\\/photos.kcdn.kz\\/a\\/1-400x300.jpg","https:\\/\\/photos.kcdn.kz\\/a\\/1-full.jpg"],"addedAt":"2026-10-20T10:00:00"}</script>');
    expect(d.description).toBe("Хорошая квартира");
    expect(d.photos).toHaveLength(1);
    expect(d.photos[0]).toMatch(/-750x470\.jpg$/);
    expect(d.published).toBe("2026-10-20T10:00:00");
  });
});
