import { describe, expect, it } from "vitest";
import {
  clientStatusReasonError,
  needsReason,
  needsResumeDate,
  reasonsFor,
  PAUSED_STATUS,
  CLOSED_LOST_STATUS,
  DEAL_DONE_STATUS,
  PAUSE_REASONS,
  CLOSE_REASONS,
  CLIENT_FUNNEL_STATUSES,
  NEW_CLIENT_STATUS,
  newClientStatusFields,
} from "../client-status";

describe("статус при создании клиента", () => {
  it("по умолчанию создаёт нового клиента и отбрасывает скрытые поля", () => {
    expect(newClientStatusFields({ reason: "Другое", status_comment: "старое", resume_date: "2026-01-01" }))
      .toEqual({ fields: { completed: NEW_CLIENT_STATUS, reason: "", status_comment: "", resume_date: "" } });
  });

  it.each(CLIENT_FUNNEL_STATUSES)("принимает этап «%s», завершение ожидает оформления сделки", completed => {
    const result = newClientStatusFields({ completed, reason: "Другое", status_comment: "Причина", resume_date: "2028-02-29" });
    expect(result).toMatchObject({ fields: {
      completed: completed === DEAL_DONE_STATUS ? "Сделка в процессе" : completed,
      resume_date: completed === PAUSED_STATUS ? "2028-02-29" : "",
    } });
  });

  it("отклоняет посторонние статусы и неполные данные", () => {
    expect(newClientStatusFields({ completed: "произвольный" })).toHaveProperty("error");
    expect(newClientStatusFields({ completed: CLOSED_LOST_STATUS })).toHaveProperty("error");
    expect(newClientStatusFields({ completed: CLOSED_LOST_STATUS, reason: "Другое" })).toHaveProperty("error");
    for (const resume_date of ["", "2026-02-29", "текст"]) {
      expect(newClientStatusFields({ completed: PAUSED_STATUS, reason: "Изменились планы", resume_date })).toHaveProperty("error");
    }
  });
});

describe("client-status", () => {
  it("требует причину и непустой комментарий для «Другое»", () => {
    expect(clientStatusReasonError(PAUSED_STATUS, "  ", "")).toBeTruthy();
    expect(clientStatusReasonError(CLOSED_LOST_STATUS, " Другое ", "  ")).toBeTruthy();
    expect(clientStatusReasonError(CLOSED_LOST_STATUS, "Другое", "Клиент переехал")).toBeNull();
    expect(clientStatusReasonError(PAUSED_STATUS, "Изменились планы", "")).toBeNull();
    expect(clientStatusReasonError(DEAL_DONE_STATUS, "", "")).toBeNull();
  });

  it("причина нужна только для паузы и закрытия", () => {
    expect(needsReason(PAUSED_STATUS)).toBe(true);
    expect(needsReason(CLOSED_LOST_STATUS)).toBe(true);
    expect(needsReason(DEAL_DONE_STATUS)).toBe(false);
    expect(needsReason("Новый Клиент")).toBe(false);
  });
  it("дата возобновления — только для паузы", () => {
    expect(needsResumeDate(PAUSED_STATUS)).toBe(true);
    expect(needsResumeDate(CLOSED_LOST_STATUS)).toBe(false);
  });
  it("списки причин не пересекаются по смыслу и не пусты", () => {
    const paused = reasonsFor(PAUSED_STATUS);
    const closed = reasonsFor(CLOSED_LOST_STATUS);
    expect(paused.length).toBeGreaterThan(0);
    expect(closed.length).toBeGreaterThan(0);
    expect(reasonsFor(DEAL_DONE_STATUS)).toEqual([]);
  });
  it("причины паузы различаются для аренды и покупки", () => {
    const arenda = reasonsFor(PAUSED_STATUS, "arenda");
    const prodaja = reasonsFor(PAUSED_STATUS, "prodaja");
    expect(arenda).toEqual([
      "Отложил аренду",
      "Временно нет подходящих вариантов",
      "Уехал / временно недоступен",
      "Изменились обстоятельства",
      "Другое",
    ]);
    expect(prodaja).toEqual([
      "Отложил покупку",
      "Ждёт продажи своей недвижимости",
      "Ждёт одобрения ипотеки",
      "Не определился с бюджетом",
      "Временно нет подходящих вариантов",
      "Уехал / временно недоступен",
      "Изменились обстоятельства",
      "Другое",
    ]);
    expect(reasonsFor(PAUSED_STATUS)).toEqual(PAUSE_REASONS);
  });
  it("причины закрытия различаются для аренды и покупки", () => {
    const arenda = reasonsFor(CLOSED_LOST_STATUS, "arenda");
    const prodaja = reasonsFor(CLOSED_LOST_STATUS, "prodaja");
    expect(arenda).toEqual([
      "Арендовал самостоятельно",
      "Арендовал через другое агентство",
      "Передумал арендовать",
      "Не устроили цены",
      "Не найден подходящий объект",
      "Не выходит на связь",
      "Нет финансирования",
      "Изменились планы",
      "Другое",
    ]);
    expect(prodaja).toEqual([
      "Купил самостоятельно",
      "Купил через другое агентство",
      "Передумал покупать",
      "Не устроили цены",
      "Не найден подходящий объект",
      "Не выходит на связь",
      "Нет финансирования",
      "Отказ банка / ипотеки",
      "Изменились планы",
      "Другое",
    ]);
    expect(reasonsFor(CLOSED_LOST_STATUS)).toEqual(CLOSE_REASONS);
  });
});
