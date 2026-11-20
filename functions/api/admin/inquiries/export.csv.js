// GET /api/admin/inquiries/export.csv — CSV of the inquiries matching the current filter (spec M15; super admin).
// Same query parameters as the list. UTF-8 with BOM so Excel shows Chinese correctly. Every export is audited.
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail } from "../../../../server/lib/http.js";
import { buildInquiryFilter, EXPORT_MAX_ROWS, toCsv } from "../../../../server/lib/inquiries.js";
import { inquiryStatusLabel } from "../../../../src/lib/admin/inquiry-status.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "inquiries.export");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const filter = buildInquiryFilter(new URL(request.url).searchParams);
  if (filter.error) return fail(400, "bad-request", filter.error);
  const { results } = await env.DB.prepare(
    `SELECT id, created_at, name, service, contact_method, contact_value, message, status, email_sent, closed_at
       FROM inquiries ${filter.clause} ORDER BY created_at DESC, id DESC LIMIT ?`,
  )
    .bind(...filter.binds, EXPORT_MAX_ROWS)
    .all();

  const f = filter.filters;
  const conditions = [
    f.status && `狀態：${f.status === "open" ? "未結案" : inquiryStatusLabel(f.status)}`,
    f.service && `服務：${f.service}`,
    (f.from || f.to) && `日期：${f.from || "不限"}～${f.to || "不限"}`,
    f.q && "含關鍵字",
  ].filter(Boolean);
  await audit(env, request, {
    actorId: user.id,
    action: "inquiries_exported",
    target: "inquiries",
    summary: `匯出詢問紀錄 ${results.length} 筆（${conditions.length ? conditions.join("、") : "全部"}）`,
  });

  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  return new Response(toCsv(results), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="inquiries-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
