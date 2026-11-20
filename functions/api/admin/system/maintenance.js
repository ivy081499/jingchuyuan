// POST /api/admin/system/maintenance — run the daily maintenance now (spec M18, super admin).
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { ok } from "../../../../server/lib/http.js";
import { runMaintenanceNow } from "../../../../server/lib/maintenance.js";

export async function onRequestPost(context) {
  const denied = requirePermission(context, "system.manage");
  if (denied) return denied;
  const { user } = getAuth(context);
  const result = await runMaintenanceNow(context.env, { request: context.request, actorId: user.id });
  return ok({ ...result, message: "系統維護已完成" });
}
