// /api/admin/inquiries/:id (spec M15)
// GET    — full inquiry, internal notes (author + time) and status history (view: super admin, support)
// PATCH  — { status, from } change status along the flow; closed_at set on 已結案／無後續 (update: super admin, support);
//          audited with id and statuses only (inquiry_events go away with the inquiry, the audit log stays)
// DELETE — permanently delete with its notes and history; audited (super admin)
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, ok, readJsonBody } from "../../../../server/lib/http.js";
import { findInquiry, parseId, toDetail } from "../../../../server/lib/inquiries.js";
import { canMoveTo, CLOSED_STATUSES, inquiryStatusLabel, isInquiryStatus, NEXT_STATUSES } from "../../../../src/lib/admin/inquiry-status.js";

const notFound = () => fail(404, "not-found", "找不到這筆詢問，可能已被刪除");

async function loadDetail(env, row) {
  const { results: notes } = await env.DB.prepare(
    `SELECT n.id, n.body, n.created_at, n.author_id, u.name AS author_name, u.email AS author_email
       FROM inquiry_notes n LEFT JOIN admin_users u ON u.id = n.author_id
      WHERE n.inquiry_id = ? ORDER BY n.created_at, n.id`,
  )
    .bind(row.id)
    .all();
  const { results: events } = await env.DB.prepare(
    `SELECT e.id, e.from_status, e.to_status, e.at, e.actor_id, u.name AS actor_name, u.email AS actor_email
       FROM inquiry_events e LEFT JOIN admin_users u ON u.id = e.actor_id
      WHERE e.inquiry_id = ? ORDER BY e.at, e.id`,
  )
    .bind(row.id)
    .all();
  const person = (id, name, email) => (id == null ? null : { id, name: name || email || `帳號 ${id}` });
  return {
    inquiry: { ...toDetail(row), nextStatuses: NEXT_STATUSES[row.status] || [] },
    notes: notes.map((n) => ({ id: n.id, body: n.body, createdAt: n.created_at, author: person(n.author_id, n.author_name, n.author_email) })),
    events: events.map((e) => ({
      id: e.id,
      from: e.from_status,
      fromLabel: e.from_status ? inquiryStatusLabel(e.from_status) : "",
      to: e.to_status,
      toLabel: inquiryStatusLabel(e.to_status),
      at: e.at,
      actor: person(e.actor_id, e.actor_name, e.actor_email),
    })),
  };
}

export async function onRequestGet(context) {
  const denied = requirePermission(context, "inquiries.view");
  if (denied) return denied;
  const id = parseId(context.params.id);
  if (!id) return notFound();
  const row = await findInquiry(context.env, id);
  if (!row) return notFound();
  return ok(await loadDetail(context.env, row));
}

export async function onRequestPatch(context) {
  const denied = requirePermission(context, "inquiries.update");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);
  const id = parseId(context.params.id);
  if (!id) return notFound();

  const body = await readJsonBody(request);
  if (!body || !isInquiryStatus(body.status)) return fail(400, "bad-request", "請選擇要變更的狀態");
  const row = await findInquiry(env, id);
  if (!row) return notFound();
  // `from` = the status the user saw; refuse when someone else changed it meanwhile.
  if (body.from !== undefined && body.from !== row.status) {
    return fail(409, "conflict", `這筆詢問的狀態已被改為「${inquiryStatusLabel(row.status)}」，請重新整理後再操作`);
  }
  if (!canMoveTo(row.status, body.status)) {
    return fail(400, "invalid-transition", `無法從「${inquiryStatusLabel(row.status)}」改為「${inquiryStatusLabel(body.status)}」`);
  }

  const now = Date.now();
  const closedAt = CLOSED_STATUSES.includes(body.status) ? (CLOSED_STATUSES.includes(row.status) ? row.closed_at ?? now : now) : null;
  const update = await env.DB.prepare("UPDATE inquiries SET status = ?, closed_at = ? WHERE id = ? AND status = ?")
    .bind(body.status, closedAt, id, row.status)
    .run();
  if (!update.meta?.changes) return fail(409, "conflict", "這筆詢問剛被其他人更新，請重新整理後再操作");
  await env.DB.prepare("INSERT INTO inquiry_events (inquiry_id, actor_id, from_status, to_status, at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, user.id, row.status, body.status, now)
    .run();
  // No personal data in the audit log: id and statuses only.
  await audit(env, request, {
    actorId: user.id,
    action: "inquiry_status_changed",
    target: `inquiry:${id}`,
    summary: `詢問 #${id} 狀態：${inquiryStatusLabel(row.status)} → ${inquiryStatusLabel(body.status)}`,
  });

  return ok({ ...(await loadDetail(env, await findInquiry(env, id))), message: `已改為「${inquiryStatusLabel(body.status)}」` });
}

export async function onRequestDelete(context) {
  const denied = requirePermission(context, "inquiries.delete");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);
  const id = parseId(context.params.id);
  if (!id) return notFound();
  const row = await findInquiry(env, id);
  if (!row) return notFound();

  await env.DB.batch([
    env.DB.prepare("DELETE FROM inquiry_notes WHERE inquiry_id = ?").bind(id),
    env.DB.prepare("DELETE FROM inquiry_events WHERE inquiry_id = ?").bind(id),
    env.DB.prepare("DELETE FROM inquiries WHERE id = ?").bind(id),
  ]);
  // No personal data in the audit log: id, date and status only.
  const date = new Date(row.created_at + 8 * 3600 * 1000).toISOString().slice(0, 10);
  await audit(env, request, {
    actorId: user.id,
    action: "inquiry_deleted",
    target: `inquiry:${id}`,
    summary: `刪除詢問 #${id}（${date} 送出，狀態：${inquiryStatusLabel(row.status)}）`,
  });
  return ok({ message: "已刪除這筆詢問" });
}
