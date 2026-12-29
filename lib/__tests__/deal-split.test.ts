import { describe, it, expect } from "vitest";
import { cleanParticipants, validateParticipants, computeSplit, parseSplit, creditShares } from "../deal-split";

const p = (name: string, percent: number, kind: "employee" | "external" = "employee", role = "Брокер") => ({ kind, name, role, percent });

describe("совместная сделка: расчёт долей", () => {
  it("считает суммы от комиссии и остаток компании", () => {
    const s = computeSplit(100_000, [p("Артур", 30), p("Партнёр", 20, "external", "Партнёр")]);
    expect(s.participants.map(r => r.amount)).toEqual([30_000, 20_000]);
    expect(s.company_percent).toBe(50);
    expect(s.company_amount).toBe(50_000);
  });

  it("сумма всех частей равна комиссии даже при округлении", () => {
    const s = computeSplit(100, [p("А", 33.333), p("Б", 33.333)]);
    const total = s.participants.reduce((a, r) => a + r.amount, 0) + s.company_amount;
    expect(Math.round(total * 100) / 100).toBe(100);
  });

  it("100% участникам — доля компании нулевая", () => {
    const s = computeSplit(80_000, [p("А", 60), p("Б", 40)]);
    expect(s.company_percent).toBe(0);
    expect(s.company_amount).toBe(0);
  });

  it("нулевая или некорректная комиссия не даёт NaN", () => {
    const s = computeSplit(NaN, [p("А", 50)]);
    expect(s.participants[0].amount).toBe(0);
    expect(s.company_amount).toBe(0);
  });
});

describe("совместная сделка: проверка ввода", () => {
  it("требует участника, процент и сумму не больше 100", () => {
    expect(validateParticipants([])).toMatch(/участника/);
    expect(validateParticipants([p("А", 0)])).toMatch(/процент/);
    expect(validateParticipants([p("А", 101)])).toMatch(/больше 100/);
    expect(validateParticipants([p("А", 60), p("Б", 50)])).toMatch(/больше 100/);
    expect(validateParticipants([p("А", 60), p("Б", 40)])).toBeNull();
  });

  it("не принимает одну долю, повторный профиль и незаполненную строку", () => {
    const first = { ...p("А", 40), profile_id: 7 };
    expect(validateParticipants([first])).toMatch(/двух/);
    expect(validateParticipants([first, { ...first, name: "Б" }])).toMatch(/дважды/);
    const input = [first, p("Б", 40), p("", 0)];
    expect(validateParticipants(cleanParticipants(input), input)).toMatch(/строки/);
    expect(validateParticipants([first, { ...first, profile_id: 8 }])).toBeNull();
  });

  it("не зачисляет долю при ошибке в записи процента", () => {
    const raw = [{ ...p("А", 0), percent: "20,5,5" }, p("Б", 40)];
    expect(validateParticipants(cleanParticipants(raw), raw)).toMatch(/процент/);
  });

  it("сохраняет связь долей с профилями при изменении комиссии", () => {
    const rows = [{ ...p("А", 37.5), profile_id: 7 }, { ...p("Б", 42.5), profile_id: 8 }];
    const saved = parseSplit(computeSplit(100000, rows))!;
    const changed = computeSplit(200000, saved.participants);
    expect(changed.participants.map(r => [r.profile_id, r.amount])).toEqual([[7, 75000], [8, 85000]]);
    expect(changed.company_amount).toBe(40000);
  });

  it("очистка: убирает пустые имена, понимает запятую в проценте", () => {
    const rows = cleanParticipants([{ name: "  Артур ", percent: "12,5" }, { name: "  ", percent: 10 }, null, { name: "Партнёр", kind: "external", percent: 5 }]);
    expect(rows).toEqual([
      { kind: "employee", name: "Артур", role: "Брокер", percent: 12.5 },
      { kind: "external", name: "Партнёр", role: "Брокер", percent: 5 },
    ]);
  });
});

describe("совместная сделка: аналитика брокеров", () => {
  it("обычная сделка — вся комиссия основному брокеру", () => {
    expect(creditShares(100_000, " Артур ", null)).toEqual([{ name: "Артур", amount: 100_000 }]);
    expect(creditShares(100_000, "", null)).toEqual([]);
  });

  it("совместная — по долям участников, в том числе из JSON-строки", () => {
    const split = computeSplit(100_000, [p("Артур", 40), p("Аида", 30)]);
    expect(creditShares(100_000, "Артур Романов и Аида", split)).toEqual([
      { name: "Артур", amount: 40_000 },
      { name: "Аида", amount: 30_000 },
    ]);
    expect(parseSplit(JSON.stringify(split))?.company_amount).toBe(30_000);
  });

  it("повреждённые данные не ломают расчёт", () => {
    expect(parseSplit("{не json")).toBeNull();
    expect(parseSplit({ participants: [] })).toBeNull();
    expect(creditShares(50_000, "Аида", "мусор")).toEqual([{ name: "Аида", amount: 50_000 }]);
  });
});
