import { normalizeContractStatus } from "@/lib/contract-status";
import { contractForWrite } from "@/lib/contract-number";
import { NextRequest, NextResponse } from "next/server";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/supabase/service";
import { logActivity, buildChanges, buildUpdateMessage, fetchNextActions } from "@/lib/activity";
import { updateWithColumnFallback } from "@/lib/supabase-column-fallback";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { clientListLink, dealListLink } from "@/lib/notify-links";
import { CLOSED_DEAL_STATUSES, DEAL_TABLE_MAP } from "@/lib/deal-types";
import { requireUser, requireAdmin, forbidden } from "@/lib/route-auth";
import { clientBudgetError } from "@/lib/money-input";
import { brokerProfile, canAccessRecord, crmRole, resolveClientBroker } from "@/lib/crm-access";
import { CLIENT_FUNNEL_STATUSES, activeClientStatus, clientStatusReasonError, DEAL_DONE_STATUS, needsResumeDate, validResumeDate } from "@/lib/client-status";

const TABLE_MAP: Record<string, string> = {
  arenda: "clients_arenda",
  prodaja: "clients_prodaja",
};

// Одна карточка для диплинка ?view=<id> (открытие без выгрузки всего списка)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ category: string; id: string }> }
) {
  try {
    const { category, id } = await params;
    const table = TABLE_MAP[category];
    if (!table) return NextResponse.json({ error: "Неизвестная категория" }, { status: 400 });
    const gate = await requireUser();
    if (gate.denied) return gate.denied;
    if (!await canAccessRecord(gate.supabase, table, id)) return forbidden();
    if (request.nextUrl.searchParams.get("section") === "linked-deal") {
      const matches = await Promise.all(Object.entries(DEAL_TABLE_MAP).map(async ([type, dealTable]) => {
        const { data, error } = await gate.supabase.from(dealTable)
          .select("id,category,address,created_at,rental_start_date,rental_end_date,rental_released_at")
          .eq("client_table", table).eq("client_id", id).in("completed", CLOSED_DEAL_STATUSES)
          .order("created_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false })
          .limit(20);
        if (error) throw new Error("Не удалось загрузить связанную сделку");
        return (data ?? []).map(row => ({ ...row, href: dealListLink(type, row.category, row.id) }));
      }));
      const deals = matches.flat().sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
      const latest = deals[0];
      const deal = latest ? {
        href: latest.href, rental_start_date: latest.rental_start_date, rental_end_date: latest.rental_end_date,
        rental_released_at: latest.rental_released_at,
      } : null;
      return NextResponse.json({ deal, deals });
    }
    const { data, error } = await serviceClient.from(table).select("*").eq("id", id).maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: "Не найден" }, { status: 404 });
    // «Следующее действие» — ближайшая открытая задача клиента
    const nextActions = await fetchNextActions(gate.supabase, table, [Number(id)]);
    return NextResponse.json({ ...data, next_action: nextActions.get(Number(id)) || null });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ category: string; id: string }> }
) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { category, id } = await params;
  const body = await request.json().catch(() => null);
  if (!Object.hasOwn(TABLE_MAP, category) || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) ||
      body?.action !== "restore-contact" || !validResumeDate(body.resume_date)) {
    return NextResponse.json({ error: "Проверьте клиента и дату повторного контакта" }, { status: 400 });
  }
  const table = TABLE_MAP[category];
  if (!await canAccessRecord(gate.supabase, table, id)) return forbidden();
  const { data, error } = await serviceClient.rpc("crm_restore_contact", {
    p_table: table, p_id: Number(id), p_date: body.resume_date,
  });
  if (error) {
    console.error("[clients] crm_restore_contact", error.code);
    return NextResponse.json({ error: "Не удалось восстановить задачу повторного контакта" }, { status: 500 });
  }
  if (data !== true) return NextResponse.json({
    error: "Карточка изменилась или задача уже существует. Откройте карточку заново.",
  }, { status: 409 });
  return NextResponse.json({ restored: true });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ category: string; id: string }> }
) {
  try {
    const { category, id } = await params;
    const table = TABLE_MAP[category];
    if (!table) return NextResponse.json({ error: "Неизвестная категория" }, { status: 400 });

    const gate = await requireUser();
    if (gate.denied) return gate.denied;
    if (!await canAccessRecord(gate.supabase, table, id)) return forbidden();
    const supabase = await createClient();
    const body = await request.json();
    // Существующую строку читаем через service-клиент: select("*") включает
    // phone, а у роли authenticated его нет (RLS v2) — сохранение карточки
    // падало с "permission denied for table clients_arenda".
    const { data: existing, error: readError } = await serviceClient.from(table).select("*").eq("id", id).maybeSingle();
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
    if (!existing) return NextResponse.json({ error: "Клиент не найден" }, { status: 404 });
    assertAttachmentLinks(gate.user.id, [body.documents, body.contract_file], [existing.documents, existing.contract_file]);

    const stale = () => NextResponse.json({ error: "Карточка уже изменилась. Откройте её заново перед сохранением." }, { status: 409 });
    if (!Number.isSafeInteger(body.crm_version) || existing.crm_version !== body.crm_version) return stale();
    const budgetError = clientBudgetError(body.amount_min === undefined ? existing.amount_min : body.amount_min,
      body.amount === undefined ? existing.amount : body.amount);
    if (budgetError) return NextResponse.json({ error: budgetError }, { status: 400 });
    const status = typeof body.completed === "string" ? activeClientStatus(body.completed.trim()) : body.completed;
    if (status !== undefined && status !== existing.completed && !CLIENT_FUNNEL_STATUSES.some(value => value === status)) {
      return NextResponse.json({ error: "Выберите актуальный статус клиента" }, { status: 400 });
    }
    const paused = needsResumeDate(status === undefined ? existing.completed : status);
    const resumeDate = typeof body.resume_date === "string" ? body.resume_date.trim() : body.resume_date;
    if (paused && (resumeDate !== undefined || !needsResumeDate(existing.completed)) &&
        !validResumeDate(resumeDate === undefined ? existing.resume_date : resumeDate)) {
      return NextResponse.json({ error: "Укажите корректную дату повторного контакта" }, { status: 400 });
    }
    if (status === DEAL_DONE_STATUS && existing.completed !== DEAL_DONE_STATUS) {
      return NextResponse.json({ error: "Завершите сделку из карточки клиента" }, { status: 400 });
    }
    if (status !== undefined || body.reason !== undefined || body.status_comment !== undefined) {
      const reasonError = clientStatusReasonError(
        status === undefined ? existing.completed : status,
        body.reason === undefined ? existing.reason : body.reason,
        body.status_comment === undefined ? existing.status_comment : body.status_comment,
      );
      if (reasonError) return NextResponse.json({ error: reasonError }, { status: 400 });
    }

    if ((body.payment_method || body.pet_details) && (!Object.hasOwn(existing, "payment_method") || !Object.hasOwn(existing, "pet_details"))) {
      return NextResponse.json({ error: "Не удалось сохранить новые поля. Примените supabase-crm-client-preferences.sql" }, { status: 503 });
    }
    const updateRow: Record<string, unknown> = {
      type: body.type,
      area: body.area,
      area_min: body.area_min,
      area_max: body.area_max,
      address: body.address,
      jk: body.jk,
      contract: contractForWrite(body.contract, body.contractAuto),
      source: body.source,
      contract_comment: body.contract_comment,
      move_in_date: body.move_in_date,
      pets: body.pets,
      pet_details: body.pet_details,
      payment_method: body.payment_method,
      contract_status: body.contract_status === undefined ? undefined : normalizeContractStatus(body.contract_status),
      contract_date: body.contract_date,
      contract_valid_until: body.contract_valid_until,
      contract_file: body.contract_file,
      date: body.date,
      name: body.name,
      rooms: body.rooms,
      district: body.district,
      amount: body.amount,
      amount_min: body.amount_min,
      furniture: body.furniture,
      rental_period: body.rental_period,
      phone: body.phone,
      ...(typeof body.city === "string" ? { city: body.city.trim().slice(0, 150) } : {}),
      who_lives: body.who_lives,
      people_count: body.people_count,
      notes: body.notes,
      completed: status,
      documents: body.documents,
      preferences: body.preferences,
      client_category: body.client_category,
      tags: body.tags,
      premise_type: body.premise_type,
      finishing: body.finishing,
      contract_type: body.contract_type,
      contract_kind: body.contract_kind,
      reason: body.reason,
      status_comment: body.status_comment,
      resume_date: paused ? resumeDate : status !== undefined ? "" : undefined,
    };
    const brokerChanged = (typeof body.broker === "string" && body.broker !== (existing.broker ?? "")) ||
      (body.broker_id !== undefined && body.broker_id !== (existing.broker_id ?? null));
    if (brokerChanged) {
      if (await crmRole(gate.user.id) !== "admin") return forbidden("Назначение меняет администратор");
      if (body.broker_id != null) {
        const assignment = await resolveClientBroker(body.broker_id, gate.user.id, true);
        if (!assignment) return NextResponse.json({ error: "Выберите действующего брокера" }, { status: 400 });
        Object.assign(updateRow, assignment);
      } else {
        updateRow.broker = typeof body.broker === "string" ? body.broker.trim() : "";
        updateRow.broker_id = updateRow.broker ? await brokerProfile(String(updateRow.broker)) : null;
        if (updateRow.broker && !updateRow.broker_id) return NextResponse.json({ error: "Выберите брокера из списка" }, { status: 400 });
      }
    }
    if (body.type === "Земля" || body.type === "Дома") {
      updateRow.area_unit = body.area_unit;
      updateRow.plot_type = body.plot_type;
      updateRow.purpose = body.purpose;
      updateRow.communications = body.communications;
      updateRow.access = body.access;
      updateRow.plot_shape = body.plot_shape;
      updateRow.relief = body.relief;
      updateRow.restrictions = body.restrictions;
    }
    // Как и чтение выше: update().select("*") делает RETURNING * с phone.
    const { data, error } = await updateWithColumnFallback(serviceClient, table, updateRow, id, body.crm_version);
    if (error) return NextResponse.json({ error: error.message }, { status: error.code === "PT409" ? 409 : 500 });
    if (!data) return stale();
    const changes = buildChanges(existing || {}, data);
    if (changes.length > 0) {
      const snapshot = { data, existing, changes, table, category, body };
      after(async () => {
        const actorUserId = await getActorUserId(supabase);
        await Promise.all([
          logActivity({
            client_table: snapshot.table,
            client_id: snapshot.data.id,
            client_name: snapshot.data.name || snapshot.existing?.name || "",
            action: "update",
            message: buildUpdateMessage(snapshot.changes),
            changes: snapshot.changes,
          }),
          notifyAll({
            key: "clients_update",
            message: "Изменён клиент: «" + (snapshot.data.name || snapshot.existing?.name || "") + "»",
            related_to: clientListLink(snapshot.category, snapshot.data.type || snapshot.existing?.type, snapshot.data.id),
            related_id: snapshot.data.id,
            actorUserId,
          }),
        ]);
      });
    }
    // Чужой клиент: телефон в ответе скрываем, чтобы он не утёк в клиентский стейт
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ category: string; id: string }> }
) {
  try {
    const { category, id } = await params;
    const table = TABLE_MAP[category];
    if (!table) return NextResponse.json({ error: "Неизвестная категория" }, { status: 400 });

    // ТЗ: удаление клиентов — только администратор
    const gate = await requireAdmin();
    if (gate.denied) return gate.denied;
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) || !Object.hasOwn(TABLE_MAP, category)) {
      return NextResponse.json({ error: "Некорректная карточка" }, { status: 400 });
    }
    if (request.nextUrl.searchParams.get("mode") === "permanent") {
      const { data: removed, error } = await serviceClient.rpc("crm_delete_client", {
        p_actor: gate.user.id, p_table: table, p_id: Number(id),
      });
      if (error) {
        const status = error.code === "PT409" ? 409 : error.code === "P0002" ? 404 : error.code === "42501" ? 403 : 500;
        if (status === 500) console.error("[clients] permanent delete", error.code);
        return NextResponse.json({ error: status === 500 ? "Не удалось удалить клиента" : error.message }, { status });
      }
      after(async () => {
        await logActivity({
          client_table: table, client_id: Number(id), client_name: removed.name || "",
          action: "delete", message: "Удалил карточку клиента навсегда",
        });
      });
      return NextResponse.json({ success: true, deleted: removed.id });
    }
    const supabase = await createClient();
    // Удаление сразу возвращает строки — отдельный select не нужен.
    // Удаление и id автора — независимо, параллельно.
    const [delRes, actorUserId] = await Promise.all([
      // service-клиент: delete().select("*") иначе упирается в phone (RLS v2)
      serviceClient.from(table).update({ archived_at: new Date().toISOString() }).is("archived_at", null).eq("id", id).select("*"),
      getActorUserId(supabase),
    ]);
    if (delRes.error) return NextResponse.json({ error: delRes.error.message }, { status: 500 });
    const existing = (delRes.data || [])[0] as { name?: string; type?: string } | undefined;
    if (existing) {
      // Журнал и уведомления — после ответа: на скорость удаления не влияют
      const row = existing;
      after(async () => {
        await Promise.all([
          logActivity({
            client_table: table,
            client_id: Number(id),
            client_name: row.name || "",
            action: "update",
            message: "Архивировал клиента",
          }),
          notifyAll({
            key: "clients_delete",
            message: "Клиент в архиве: «" + (row.name || "") + "»",
            related_to: clientListLink(category, row.type),
            actorUserId,
          }),
        ]);
      });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
