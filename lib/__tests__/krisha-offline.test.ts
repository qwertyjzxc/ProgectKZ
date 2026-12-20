import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as addClientObject } from "@/app/api/client-objects/route";
import { POST as importObjects } from "@/app/api/objects/route";
import { POST as syncObjects } from "@/app/api/objects/sync/route";
import { GET as loadCatalogue } from "@/app/api/krisha/route";
import { DELETE as deleteListing, PATCH as moveListing } from "@/app/api/krisha/[id]/route";

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), requireManager: vi.fn() }));

vi.mock("@/lib/supabase/service", () => ({ serviceClient: db }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db }));
vi.mock("@/lib/crm-access", () => ({ canAccessRecord: async () => true }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/route-auth", () => ({
  requireUser: async () => ({ user: { id: "broker-user" }, supabase: db }),
  requireManager: db.requireManager,
  requireCronOrAdmin: async () => ({}),
}));

function addLink(url: string) {
  return addClientObject(new NextRequest("http://localhost/api/client-objects", {
    method: "POST",
    body: JSON.stringify({ client_table: "clients_arenda", client_id: 4, source: "krisha", krisha_url: url }),
  }));
}

function move(from: string, to: string) {
  return moveListing(new NextRequest("http://localhost/api/krisha/123456", {
    method: "PATCH",
    body: JSON.stringify({ from, to }),
  }), { params: Promise.resolve({ id: "123456" }) });
}

function remove(from: string) {
  return deleteListing(new NextRequest("http://localhost/api/krisha/123456?from=" + from, {
    method: "DELETE",
  }), { params: Promise.resolve({ id: "123456" }) });
}

describe("Krisha links work offline", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.requireManager.mockResolvedValue({ supabase: db });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected outbound request")));
  });

  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("remembers a new link and adds it to the selected client", async () => {
    const insert = vi.fn(() => ({ select: async () => ({ data: [{ id: 10 }] }) }));
    db.from.mockImplementation(table => {
      const records: Record<string, unknown[]> = {
        clients_arenda: [{ id: 4, name: "Клиент" }],
        profiles: [{ id: 2, full_name: "Брокер" }],
        objects: [],
      };
      const query = {
        insert,
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: async () => ({ data: records[table], error: null }),
      };
      return query;
    });
    db.rpc.mockResolvedValue({ data: { title: "Объявление", owner_id: null }, error: null });

    const response = await addLink("https://www.krisha.kz/a/show/123456?utm_source=share");
    expect(response.status).toBe(201);
    expect(db.rpc).toHaveBeenCalledWith("remember_crm_krisha_listing", {
      p_krisha_id: 123456,
      p_listing: expect.objectContaining({ krisha_url: "https://krisha.kz/a/show/123456" }),
    });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      client_table: "clients_arenda", client_id: 4, krisha_id: 123456,
    }));
  });

  it("saves a link independently of a client", async () => {
    const query = { select: () => query, eq: () => query, order: () => query,
      limit: async () => ({ data: [], error: null }) };
    db.from.mockReturnValue(query);
    db.rpc.mockResolvedValue({ data: { title: "Объявление", owner_id: null }, error: null });
    const response = await importObjects(new NextRequest("http://localhost/api/objects", { method: "POST",
      body: JSON.stringify({ krisha_url: "https://krisha.kz/a/show/123456" }) }));
    expect(response.status).toBe(200);
    expect(db.rpc).toHaveBeenCalledWith("remember_crm_krisha_listing", {
      p_krisha_id: 123456, p_listing: expect.objectContaining({ krisha_url: "https://krisha.kz/a/show/123456" }),
    });
    expect(db.from).toHaveBeenCalledExactlyOnceWith("objects");
  });

  it("rejects a foreign link before writing to the database", async () => {
    const response = await addLink("https://krisha.kz.example.com/a/show/123456");
    expect(response.status).toBe(400);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("finds a pasted listing URL in the archive using its ID", async () => {
    const listing = { krisha_id: 123456, is_active: false };
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [listing], count: 1 }),
    };
    db.from.mockReturnValue(query);
    const search = new URLSearchParams({ status: "inactive", q: "https://krisha.kz/a/show/123456?utm_source=share" });
    const response = await loadCatalogue(new NextRequest("http://localhost/api/krisha?" + search));
    expect(response.status).toBe(200);
    expect((await response.json()).items).toEqual([listing]);
    expect(query.eq).toHaveBeenCalledWith("is_active", false);
    expect(query.eq).toHaveBeenCalledWith("krisha_id", 123456);
  });

  it("archives and restores a listing without deleting it", async () => {
    const query = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { title: "Объявление" }, error: null }),
    };
    db.from.mockReturnValue(query);

    expect((await move("saved", "inactive")).status).toBe(200);
    expect(query.update).toHaveBeenLastCalledWith({ is_active: false, removed_at: expect.any(String) });
    expect(query.eq).toHaveBeenCalledWith("is_active", true);
    expect((await move("inactive", "saved")).status).toBe(200);
    expect(query.update).toHaveBeenLastCalledWith({ is_active: true, removed_at: null });
    expect(query.eq).toHaveBeenCalledWith("is_active", false);
    expect(db.from.mock.calls).toEqual([["objects"], ["objects"]]);
  });

  it("denies catalogue deletion by non-managers and rejects the former removed status", async () => {
    db.requireManager.mockResolvedValueOnce({ denied: NextResponse.json({}, { status: 403 }) });
    expect((await remove("saved")).status).toBe(403);
    expect((await move("saved", "removed")).status).toBe(400);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it.each([["deleted", 200], ["missing", 200], ["linked", 409], ["changed", 409]])(
    "handles a transactional deletion result of %s", async (status, expected) => {
      db.rpc.mockResolvedValue({ data: { status, title: "Объявление" }, error: null });
      expect((await remove("inactive")).status).toBe(expected);
      expect(db.rpc).toHaveBeenCalledWith("delete_crm_krisha_listing", { p_id: 123456, p_expected_active: false });
    },
  );

  it("reports the required migration when the delete function is missing", async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    const response = await remove("saved");
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("supabase-krisha-catalogue-delete.sql");
  });

  it.each([importObjects, syncObjects])("disables legacy import even with its flags set", async handler => {
    vi.stubEnv("KRISHA_LIVE_ENABLED", "true");
    vi.stubEnv("KRISHA_IMPORT_ENABLED", "true");
    const response = await handler(new NextRequest("http://localhost", { method: "POST" }));
    expect(response.status).toBe(410);
    expect(db.from).not.toHaveBeenCalled();
  });
});
