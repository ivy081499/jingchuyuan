// GET /api/admin/versions — published versions, newest first (spec M16 版本列表; newest 50 are kept).
import { requirePermission } from "../../../../server/lib/guard.js";
import { ok } from "../../../../server/lib/http.js";
import { toVersionInfo } from "../../../../server/lib/publish.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "publish");
  if (denied) return denied;
  const { results } = await context.env.DB.prepare(
    `SELECT v.id, v.summary, v.published_at, v.published_by, v.deploy_status, u.name AS publisher_name, u.email AS publisher_email
       FROM content_versions v LEFT JOIN admin_users u ON u.id = v.published_by
      ORDER BY v.id DESC LIMIT 50`,
  ).all();
  return ok({ versions: results.map(toVersionInfo) });
}
