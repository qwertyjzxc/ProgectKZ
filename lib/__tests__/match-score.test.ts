import { expect, it } from "vitest";
import { candidatePattern, prepareOffer, prepareRequest, scorePair, type RequestRow, type OfferRow } from "../match-score";

const client: RequestRow = {
  id: 1, name: "", type: "Квартира", amount: 200000, rooms: "2-3", area: "",
  district: "Аль-Фарабийский район", jk: "", furniture: "", broker: "", completed: "",
};
const listing: OfferRow = {
  id: "1", property_type: "Квартиры", price: 50000000, rental_price: 180000, deal_type: "both",
  rooms: 3, area: 85, address: "", district: "Аль-Фарабийский", complex_name: "", created_at: "",
};
const rent = prepareRequest(client, true);

it("для двойного объявления сравнивает аренду с месячной ценой", () => {
  const offer = prepareOffer(listing);
  expect(scorePair(rent, offer)).toMatchObject({ score: 100, price: 180000 });
  expect(scorePair(prepareRequest(client, false), offer)).toBeNull();
});

it("не включает продажу в подбор аренды и исключает превышение бюджета свыше 20%", () => {
  expect(scorePair(rent, prepareOffer({ ...listing, deal_type: "prodaja" }))).toBeNull();
  expect(scorePair(rent, prepareOffer({ ...listing, rental_price: 240000 }))).not.toBeNull();
  expect(scorePair(rent, prepareOffer({ ...listing, rental_price: 240001 }))).toBeNull();
});

it("предварительный фильтр учитывает регистр и множественное число", () => {
  const regex = new RegExp(candidatePattern(new Set([rent.type])));
  expect(regex.test("КВАРТИРЫ")).toBe(true);
  expect(regex.test("Дом")).toBe(false);
});

it("счётчик и карточка используют одинаковую оценку", () => {
  const offer = prepareOffer({ ...listing, rooms: 4 });
  const full = scorePair(rent, offer);
  expect(full?.warnings.length).toBeGreaterThan(0);
  expect(scorePair(rent, offer, false)?.score).toBe(full?.score);
});
