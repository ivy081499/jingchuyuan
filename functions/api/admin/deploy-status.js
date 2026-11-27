// GET /api/admin/deploy-status — latest version and its deploy status (spec M16, M04 C).
// Asks the Cloudflare Pages API only when it is configured and the deploy has no result yet (refreshLatestDeploy);
// otherwise reports what is stored (and "unknown / not-configured" for the live status).
import { deployApiConfigured } from "../../../server/lib/deploy-status.js";
import { requirePermission } from "../../../server/lib/guard.js";
import { ok } from "../../../server/lib/http.js";
import { refreshLatestDeploy, toVersionInfo } from "../../../server/lib/publish.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "publish");
  if (denied) return denied;
  const { env } = context;

  const { busy, row } = await refreshLatestDeploy(env);
  const configured = deployApiConfigured(env);

  return ok({
    configured,
    ...(configured ? {} : { status: "unknown", reason: "not-configured" }),
    inProgress: busy,
    latest: toVersionInfo(row),
  });
}
