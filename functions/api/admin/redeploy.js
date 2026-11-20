// POST /api/admin/redeploy — call the Deploy Hook again for the latest version (system.manage = super admin, spec M18 A).
// Does not create a version. Refused while a deploy is in progress (unless older than 15 minutes).
import { audit } from "../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../server/lib/guard.js";
import { fail, ok } from "../../../server/lib/http.js";
import { deployInProgress, latestVersionRow, recordDeploy, toVersionInfo, triggerDeploy } from "../../../server/lib/publish.js";

export async function onRequestPost(context) {
  const denied = requirePermission(context, "system.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  if (await deployInProgress(env)) return fail(409, "deploy-in-progress", "網站正在部署中，請等部署完成後再試");
  const row = await latestVersionRow(env);
  if (!row) return fail(400, "nothing-published", "還沒有發布過任何版本");

  // Claim the row first so two clicks cannot both call the hook.
  if (String(env.DEPLOY_HOOK_URL || "").trim()) {
    const claimed = await env.DB.prepare(
      "UPDATE content_versions SET deploy_status = 'in-progress', deploy_started_at = ? WHERE id = ? AND deploy_status <> 'in-progress'",
    )
      .bind(Date.now(), row.id)
      .run();
    if (!claimed.meta?.changes) return fail(409, "deploy-in-progress", "網站正在部署中，請等部署完成後再試");
  }
  const deploy = await triggerDeploy(env);
  await recordDeploy(env, row.id, deploy);

  await audit(env, request, {
    actorId: user.id,
    action: "redeployed",
    target: `version:${row.id}`,
    summary: `重新部署第 ${row.id} 版；部署：${deploy.status}`,
  });
  const message =
    deploy.status === "in-progress" ? "已通知重新部署，約需幾分鐘" : deploy.status === "skipped-local" ? "本機環境未設定部署，沒有重新部署" : "通知部署失敗，請稍後再試";
  return ok({ version: toVersionInfo(await latestVersionRow(env)), message });
}
