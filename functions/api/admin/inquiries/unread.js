// GET /api/admin/inquiries/unread — number of 新詢問 for the sidebar badge (spec M15 提醒).
import { requirePermission } from "../../../../server/lib/guard.js";
import { ok } from "../../../../server/lib/http.js";
import { countUnhandled } from "../../../../server/lib/inquiries.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "inquiries.view");
  if (denied) return denied;
  return ok({ unhandled: await countUnhandled(context.env) });
}
