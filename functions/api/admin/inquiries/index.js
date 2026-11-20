// GET /api/admin/inquiries — 詢問紀錄 list (spec M15; super admin and support).
// Query: page (1-based), status ("open" = not closed), service, from / to (YYYY-MM-DD, Taiwan time), q (keyword).
// 20 rows per page, newest first.
import { requirePermission } from "../../../../server/lib/guard.js";
import { fail, ok } from "../../../../server/lib/http.js";
import { buildInquiryFilter, countUnhandled, PAGE_SIZE, toListItem } from "../../../../server/lib/inquiries.js";
import { INQUIRY_STATUSES } from "../../../../src/lib/admin/inquiry-status.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "inquiries.view");
  if (denied) return denied;
  const { env, request } = context;
  const params = new URL(request.url).searchParams;

  const filter = buildInquiryFilter(params);
  if (filter.error) return fail(400, "bad-request", filter.error);
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.get("page") || "1", 10) || 1));

  const { n: total } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM inquiries ${filter.clause}`).bind(...filter.binds).first();
  const { results } = await env.DB.prepare(
    `SELECT id, created_at, name, service, contact_method, status, email_sent FROM inquiries ${filter.clause}
      ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
  )
    .bind(...filter.binds, PAGE_SIZE, (page - 1) * PAGE_SIZE)
    .all();
  const { results: services } = await env.DB.prepare("SELECT DISTINCT service FROM inquiries ORDER BY service").all();

  return ok({
    items: results.map(toListItem),
    page,
    pageSize: PAGE_SIZE,
    total,
    unhandled: await countUnhandled(env),
    services: services.map((r) => r.service),
    statuses: Object.entries(INQUIRY_STATUSES).map(([value, label]) => ({ value, label })),
  });
}
