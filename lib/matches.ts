import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/supabase/service";
import { propertyDisplayTitle } from "@/lib/property-title";
import { formatBudgetRange } from "@/lib/budget-range";
import { formatMoney } from "@/lib/format";
import { acceptsMatches } from "@/lib/client-status";
import type { ClientObjectStatus } from "@/lib/client-objects";
import { candidatePattern, prepareOffer, prepareRequest, scorePair, type OfferRow, type RequestRow } from "@/lib/match-score";

const clientSources = ["clients_arenda", "clients_prodaja"] as const;
const objectSources = ["ours", "krisha"] as const;
type ClientSource = typeof clientSources[number];
type ObjectSource = typeof objectSources[number];
export type MatchSource = ClientSource | ObjectSource;

export interface Match {
  source: MatchSource;
  id: string;
  title: string;
  details: string;
  score: number;
  reasons: string[];
  warnings: string[];
  broker?: string;
  status: ClientObjectStatus | null;
  clientType: string;
  price: number;
  createdAt: string;
}

type Links = {
  client_table: ClientSource;
  client_id: number;
  source: ObjectSource;
  property_id: string | null;
  krisha_id: number | null;
  status: ClientObjectStatus;
};

interface Query {
  range(from: number, to: number): PromiseLike<{
    data: unknown[] | null;
    count: number | null;
    error: unknown;
  }>;
}

async function pages<T>(query: Query | ((first: boolean) => Query)) {
  let total: number | null = null;
  const rows: T[] = [];
  for (;;) {
    const page = typeof query === "function" ? query(!rows.length) : query;
    const { data, count, error } = await page.range(rows.length, rows.length + 999);
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data as T[]);
    total ??= count;
    if (total !== null && rows.length >= total) return rows;
  }
}

async function clients(db: SupabaseClient, table: ClientSource, ids?: string[], brokerId?: number, pattern?: string) {
  const query = db.from(table)
    .select("id,name,type,amount,amount_min,rooms,district,jk,area,area_min,area_max,area_unit,broker,completed,furniture", { count: "exact" })
    .is("archived_at", null).order("id");
  if (ids) query.in("id", ids);
  if (pattern) query.regexMatch("type", pattern);
  if (brokerId !== undefined) query.eq("broker_id", brokerId);
  const rows = await pages<RequestRow>(query);
  return rows.filter(row => acceptsMatches(row.completed)).map(row => ({
    table, row, id: String(row.id), request: prepareRequest(row, table === "clients_arenda"),
  }));
}

async function offers(db: SupabaseClient, source: ObjectSource, ids?: string[], candidates?: Clients) {
  const shared = "deal_type,price,rooms,district,address,complex_name,area,created_at";
  const key = source === "ours" ? "id" : "krisha_id";
  const pattern = candidates ? candidatePattern(new Set(candidates.map(c => c.request.type))) : "";
  if (candidates && !pattern) return [];
  const rows = await pages<OfferRow>(first => {
    const options = first ? { count: "exact" as const } : {};
    const query = source === "ours"
      ? db.from("properties").select("id,property_type,rental_price,area_unit," + shared, options).eq("status", "Активно")
      : db.from("objects").select("krisha_id,prop_type," + shared, options).eq("is_active", true).eq("crm_deal_status", "available");
    if (ids) query.in(key, ids);
    if (candidates) {
      const rent = candidates[0].table === "clients_arenda";
      query.in("deal_type", rent ? ["arenda", "Аренда", "both"] : ["pokupka", "prodaja", "Продажа", "both"]);
      query.regexMatch(source === "ours" ? "property_type" : "prop_type", pattern);
      if (candidates.every(c => c.request.max > 0)) {
        const ceiling = Math.ceil(Math.max(...candidates.map(c => c.request.max)) * 1.2);
        // A dual-purpose listing can have a separate rent or no rent specified.
        if (Number.isSafeInteger(ceiling)) query.or("price.is.null,price.lte." + ceiling + (rent ? ",deal_type.eq.both" : ""));
      }
    }
    return query.order(key);
  });
  return rows.map(row => ({ source, id: String(row[key]), offer: prepareOffer(row) }));
}

type Clients = Awaited<ReturnType<typeof clients>>;
type Offers = Awaited<ReturnType<typeof offers>>;

// client_objects has no browser policy. Scope this lookup to the already
// RLS-filtered side, then return status only for pairs visible on both sides.
async function statuses(source: MatchSource, ids: string[]) {
  const lookup = new Map<string, ClientObjectStatus>();
  for (let offset = 0; offset < ids.length; offset += 80) {
    const group = ids.slice(offset, offset + 80);
    const query = serviceClient.from("client_objects")
      .select("client_table,client_id,source,property_id,krisha_id,status", { count: "exact" })
      .is("removed_at", null).order("id");
    if (source === "ours" || source === "krisha") {
      query.eq("source", source).in(source === "ours" ? "property_id" : "krisha_id", group);
    } else query.eq("client_table", source).in("client_id", group);
    for (const link of await pages<Links>(query)) {
      lookup.set([link.client_table, link.client_id, link.source, link.property_id ?? link.krisha_id].join(":"), link.status);
    }
  }
  return lookup;
}

export type MatchKey = Pick<Match, "source" | "id">;
type Page = { offset: number; limit: number; catalog: string; candidates?: MatchKey[] };
const collator = new Intl.Collator("ru");

async function pairResults(source: MatchSource, requests: Clients, listings: Offers, minScore: number, countsOnly = false, page?: Page) {
  const reverse = source === "ours" || source === "krisha";
  const keys = (reverse ? listings : requests).map(item => item.id);
  const matches: Record<string, Match[]> = {};
  const counts: Record<string, number> = {};
  for (const key of keys) {
    matches[key] = [];
    counts[key] = 0;
  }
  let ownCount = 0;
  let filteredTotal = 0;
  const ranking: MatchKey[] = [];
  if (!requests.length || !listings.length) return { matches, counts, ownCount, filteredTotal, ranking };
  const ranked: { score: number; title: string; client: Clients[number]; listing: Offers[number] }[] = [];
  const links = countsOnly ? null : await statuses(source, keys);
  for (const client of requests) {
    for (const listing of listings) {
      const rating = scorePair(client.request, listing.offer, false);
      if (!rating || rating.score < minScore) continue;
      const key = reverse ? listing.id : client.id;
      counts[key]++;
      if (!links) continue;
      if (listing.source === "ours") ownCount++;
      if (page && page.catalog !== "all" && listing.source !== page.catalog) continue;
      const title = reverse ? client.row.name || "Без имени" : propertyDisplayTitle(listing.offer.row);
      ranked.push({ score: rating.score, title, client, listing });
    }
  }
  filteredTotal = ranked.length;
  ranked.sort((a, b) => b.score - a.score || collator.compare(a.title, b.title));
  if (page && !page.candidates && ranked.length > page.offset + page.limit && ranked.length <= 5000) {
    for (const { client, listing } of ranked) {
      ranking.push(reverse ? { source: client.table, id: client.id } : { source: listing.source, id: listing.id });
    }
  }
  for (const { client, listing, title } of page ? ranked.slice(page.offset, page.offset + page.limit) : ranked) {
    const rating = scorePair(client.request, listing.offer);
    if (!rating) continue;
    const key = reverse ? listing.id : client.id;
    const row = client.row;
    const property = listing.offer.row;
    const details = reverse
      ? [client.table === "clients_arenda" ? "Аренда" : "Покупка", row.type, formatBudgetRange(row.amount_min, row.amount), row.district]
      : [rating.price ? formatMoney(rating.price) : "Цена не указана", property.district, property.complex_name];
    matches[key].push({
      ...rating,
      source: reverse ? client.table : listing.source,
      id: reverse ? client.id : listing.id,
      title,
      details: details.filter(Boolean).join(" · "),
      broker: row.broker || undefined,
      status: links?.get([client.table, client.id, listing.source, listing.id].join(":")) ?? null,
      clientType: row.type,
      createdAt: property.created_at,
    });
  }
  return { matches, counts, ownCount, filteredTotal, ranking };
}

async function allOffers(db: SupabaseClient, candidates?: Clients, keys?: MatchKey[]) {
  return (await Promise.all(objectSources.map(source => {
    const ids = keys?.filter(key => key.source === source).map(key => key.id);
    return ids?.length === 0 ? [] : offers(db, source, ids, candidates);
  }))).flat();
}

export async function loadMatches(db: SupabaseClient, source: MatchSource, ids: string[], minScore: number, countsOnly: boolean, page?: Page) {
  if (source === "ours" || source === "krisha") {
    const listings = await offers(db, source, ids);
    const pattern = candidatePattern(new Set(listings.map(item => item.offer.type)));
    const tables = clientSources.filter(table => listings.some(item => item.offer.direction === "both" ||
      item.offer.direction === (table === "clients_arenda" ? "arenda" : "pokupka")));
    const requests = pattern ? (await Promise.all(tables.map(table => {
      const subset = page?.candidates?.filter(key => key.source === table).map(key => key.id);
      return subset?.length === 0 ? [] : clients(db, table, subset, undefined, pattern);
    }))).flat() : [];
    return pairResults(source, requests, listings, minScore, countsOnly, page);
  }
  const requests = await clients(db, source, ids);
  return pairResults(source, requests, requests.length ? await allOffers(db, requests, page?.candidates) : [], minScore, countsOnly, page);
}

// Notifications only need the matching pair, score and price. Avoid sorting
// thousands of rows and composing descriptions that nobody will see.
type AlertOffer = Pick<Match, "source" | "id" | "price" | "clientType" | "status" | "score">;

async function brokerOffers(db: SupabaseClient, table: ClientSource, brokerId: number, minScore: number) {
  const requests = await clients(db, table, undefined, brokerId);
  const result: Record<string, AlertOffer[]> = {};
  if (!requests.length) return result;
  const [listings, links] = await Promise.all([
    allOffers(db, requests), statuses(table, requests.map(client => client.id)),
  ]);
  for (const client of requests) {
    for (const listing of listings) {
      const rating = scorePair(client.request, listing.offer, false);
      if (!rating || rating.score < minScore) continue;
      const status = links.get([table, client.id, listing.source, listing.id].join(":")) ?? null;
      (result[client.id] ??= []).push({
        source: listing.source, id: listing.id, clientType: client.row.type,
        status, price: rating.price, score: rating.score,
      });
    }
  }
  return result;
}

export async function loadBrokerMatches(db: SupabaseClient, brokerId: number, minScore: number) {
  const [clients_arenda, clients_prodaja] = await Promise.all(
    clientSources.map(table => brokerOffers(db, table, brokerId, minScore))
  );
  return { clients_arenda, clients_prodaja };
}
