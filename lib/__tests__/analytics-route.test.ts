import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/analytics/route";

const gate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/route-auth", () => ({ requireManager: gate }));

afterEach(() => vi.restoreAllMocks());

function request(params: string) {
  return GET(new NextRequest("http://localhost/api/analytics?" + params));
}

it("проверяет права до чтения данных", async () => {
  gate.mockResolvedValue({ denied: new Response(null, { status: 403 }) });
  expect((await request("")).status).toBe(403);
});

it("отклоняет некорректный период вместо подстановки 12 месяцев", async () => {
  gate.mockResolvedValue({ denied: null });
  expect((await request("from=2026-02-30")).status).toBe(400);
});

it("считает финансы и конверсию при старой схеме и ограничении выдачи в одну строку", async () => {
  const deal = {
    completed: "Сделка", commission: 120, amount: 1000, expenses: 30, category: "",
    client_table: "clients_prodaja", client_id: 1, completion_date: "30.11.2026", broker: "А",
  };
  const rows: Record<string, unknown[]> = {
    deals_kvartiry: [deal, { ...deal, category: "prodaja", commission: 80, expenses: null },
      { ...deal, completed: "В процессе" }, { ...deal, completion_date: "01.12.2026" }],
    clients_prodaja: [
      { id: 1, type: "Квартира", date: "30.11.2026 16:00" },
      { id: 2, type: "Дом", date: "10.11.2026" },
      { id: 3, type: "Дом", date: "10.11.2026", archived_at: "2026-11-29" },
    ],
  };
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const gte = vi.fn();
  const lt = vi.fn();
  const supabase = {
    rpc: () => ({ abortSignal: () => ({ data: { reportVersion: 1, brokerBreakdown: [] } }) }),
    from: (table: string) => ({
      select: (fields: string) => ({
        gte,
        lt,
        order: () => ({
          range: (offset: number) => {
            if (table.startsWith("crm_report_")) {
              return { error: { code: "PGRST205", message: "missing report view" } };
            }
            if (table === "deals_kvartiry" && fields.includes("commission_split")) {
              return { error: { code: "42703", message: "column commission_split does not exist" } };
            }
            const entries = rows[table] ?? [];
            return { data: entries.slice(offset, offset + 1), count: offset ? null : entries.length };
          },
        }),
      }),
    }),
  };
  gate.mockResolvedValue({ denied: null, supabase });
  const response = await request("from=2026-11-01&to=2026-11-30&category=pokupka");
  expect(gte).toHaveBeenCalledWith("report_at", "2026-10-31T19:00:00.000Z");
  expect(lt).toHaveBeenCalledWith("report_at", "2026-11-30T19:00:00.000Z");
  expect(warn).toHaveBeenCalledTimes(4);
  expect(warn).toHaveBeenCalledWith("[schema-drift]", "deals_kvartiry", "commission_split", expect.any(String));
  expect(await response.json()).toMatchObject({
    kpi: { closedCount: 2, totalCount: 3, revenue: 200, median: 100, average: 100 },
    finance: { turnover: 2000, commission: 200, expenses: 30, profit: 90, withExpenses: 1 },
    conversion: { new: 2, converted: 1 },
    monthly: [{ key: "2026-11", revenue: 200, count: 2 }],
    topBrokers: [{ broker: "А", revenue: 200, count: 2 }],
  });
});
