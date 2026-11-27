// POST /api/admin/inquiries/:id/notes — add an internal note { body } (spec M15; super admin, support).
// Audited without the note text (it may hold personal data).
import { audit } from "../../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../../server/lib/guard.js";
import { fail, ok, readJsonBody } from "../../../../../server/lib/http.js";
import { findInquiry, parseId } from "../../../../../server/lib/inquiries.js";

const NOTE_MAX = 1000;

export async function onRequestPost(context) {
  const denied = requirePermission(context, "inquiries.update");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);
  const id = parseId(context.params.id);
  if (!id || !(await findInquiry(env, id))) return fail(404, "not-found", "找不到這筆詢問，可能已被刪除");

  const body = await readJsonBody(request);
  const text = typeof body?.body === "string" ? body.body.trim() : "";
  if (!text) return fail(400, "bad-request", "請填寫備註內容");
  if (text.length > NOTE_MAX) return fail(400, "too-long", `備註最多 ${NOTE_MAX} 字`);

  const now = Date.now();
  const result = await env.DB.prepare("INSERT INTO inquiry_notes (inquiry_id, author_id, body, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, user.id, text, now)
    .run();
  await audit(env, request, { actorId: user.id, action: "inquiry_note_added", target: `inquiry:${id}`, summary: `詢問 #${id} 新增內部備註` });
  return ok({
    note: { id: result.meta?.last_row_id ?? null, body: text, createdAt: now, author: { id: user.id, name: user.name || user.email } },
    message: "已新增備註",
  });
}
