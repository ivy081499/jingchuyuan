// GET /api/admin/deploy-status — latest version and its deploy status (spec M16, M04 C).
// Asks the Cloudflare Pages API only when it is configured and the deploy is still in progress;
// otherwise reports what is stored (and "unknown / not-configured" for the live status).
import { deployApiConfigured, fetchDeployStatus } from "../../../server/lib/deploy-status.js";
import { requirePermission } from "../../../server/lib/guard.js";
import { ok } from "../../../server/lib/http.js";
import { deployInProgress, latestVersionRow, toVersionInfo } from "../../../server/lib/publish.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "publish");
  if (denied) return denied;
  const { env } = context;

  const busy = await deployInProgress(env); // also marks deploys older than 15 minutes "unknown"
  let row = await latestVersionRow(env);
  const configured = deployApiConfigured(env);

  if (configured && row?.deploy_status === "in-progress") {
    const status = await fetchDeployStatus(env, { deployId: row.deploy_id, startedAt: row.deploy_started_at ?? row.published_at });
    if (status && status !== "in-progress") {
      await env.DB.prepare("UPDATE content_versions SET deploy_status = ? WHERE id = ? AND deploy_status = 'in-progress'").bind(status, row.id).run();
      row = await latestVersionRow(env);
    }
  }

  return ok({
    configured,
    ...(configured ? {} : { status: "unknown", reason: "not-configured" }),
    inProgress: busy && row?.deploy_status === "in-progress",
    latest: toVersionInfo(row),
  });
}
