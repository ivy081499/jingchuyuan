// GET /api/admin/dashboard — overview for the 儀表板 (spec M04). Every role may call it; each section is only
// included when the role has the matching permission (unpublished changes / last publish: "publish";
// unhandled inquiries: "inquiries.view").
import { getAuth, requirePermission } from "../../../server/lib/guard.js";
import { ok } from "../../../server/lib/http.js";
import { changedModules, loadPublishState, refreshLatestDeploy, toVersionInfo } from "../../../server/lib/publish.js";
import { hasPermission } from "../../../src/lib/admin/permissions.js";
import { findContentModule } from "../../../src/lib/content/modules.js";

async function inquirySummary(env) {
  // If the table is missing or unreadable, report zero rather than failing the whole dashboard.
  try {
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'").first();
    const { results } = await env.DB.prepare(
      "SELECT id, created_at, name, service FROM inquiries WHERE status = 'new' ORDER BY created_at DESC, id DESC LIMIT 5",
    ).all();
    return { unhandled: n, recent: results.map((r) => ({ id: r.id, createdAt: r.created_at, name: r.name, service: r.service })) };
  } catch (error) {
    console.error("dashboard-inquiries-unavailable", error instanceof Error ? error.message : String(error));
    return { unhandled: 0, recent: [] };
  }
}

export async function onRequestGet(context) {
  const denied = requirePermission(context, "dashboard.view");
  if (denied) return denied;
  const { env } = context;
  const { role } = getAuth(context).user;
  const result = {};

  if (hasPermission(role, "publish")) {
    const { drafts, published } = await loadPublishState(env);
    result.publish = {
      unpublished: changedModules(drafts, published).map((key) => ({ key, label: findContentModule(key)?.label || key })),
      latest: toVersionInfo((await refreshLatestDeploy(env)).row),
    };
  }
  if (hasPermission(role, "inquiries.view")) result.inquiries = await inquirySummary(env);

  return ok(result);
}
