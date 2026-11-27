// POST /api/admin/publish — publish all drafts (spec M16). Body: { summary? }.
// Validates the drafts as one site, stores a new content_versions row (newest 50 kept) and calls the
// Deploy Hook. Refused while the previous deploy is still in progress (unless older than 15 minutes).
import { audit } from "../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../server/lib/guard.js";
import { fail, json, ok, readJsonBody } from "../../../server/lib/http.js";
import { unavailableMediaReferences } from "../../../server/lib/media.js";
import {
  changedModules,
  DEPLOY_STALE_MS,
  deployInProgress,
  latestVersionRow,
  loadPublishState,
  moduleLabelFor,
  pruneVersions,
  recordDeploy,
  SUMMARY_MAX,
  toVersionInfo,
  triggerDeploy,
  validateSite,
} from "../../../server/lib/publish.js";
import { CONTENT_MODULES } from "../../../src/lib/content/modules.js";

const inProgress = () => fail(409, "deploy-in-progress", "上一次發布還在部署中，請等部署完成後再發布");

export async function onRequestPost(context) {
  const denied = requirePermission(context, "publish");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const body = (await readJsonBody(request)) ?? {};
  if (body.summary !== undefined && typeof body.summary !== "string") return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  const summary = (body.summary || "").trim();
  if (summary.length > SUMMARY_MAX) return fail(400, "summary-too-long", `變更摘要最多 ${SUMMARY_MAX} 字`);

  if (await deployInProgress(env)) return inProgress();

  const { drafts, published, version } = await loadPublishState(env);
  const changed = changedModules(drafts, published);
  if (version && !changed.length) return fail(400, "no-changes", "草稿和線上版本相同，沒有需要發布的修改");

  const result = validateSite(drafts);
  if (!result.ok) {
    return json({ ok: false, code: "invalid-content", message: "有內容不符合規則，請依提示到對應頁面修正後再發布", issues: result.issues }, 400);
  }
  // Images the website could not show (e.g. after restoring an old version whose image was purged from the trash).
  const unavailable = await unavailableMediaReferences(env, result.content);
  if (unavailable.length) {
    const issues = unavailable.slice(0, 50).map((ref) => ({
      module: moduleLabelFor(ref.path[0]),
      path: ref.path.join("."),
      message:
        ref.reason === "trashed"
          ? `圖片在媒體庫的回收區，請先還原該圖片或換一張：${ref.location}`
          : `圖片已從媒體庫永久刪除，請換一張：${ref.location}`,
    }));
    return json({ ok: false, code: "missing-media", message: "有圖片已不在媒體庫，網站會出現破圖，請依提示換圖後再發布", issues }, 400);
  }

  // The "no deploy in progress" check and the insert are one statement, so two publishes cannot both start a deploy.
  const now = Date.now();
  const hookConfigured = Boolean(String(env.DEPLOY_HOOK_URL || "").trim());
  const inserted = await env.DB.prepare(
    `INSERT INTO content_versions (data, summary, published_at, published_by, deploy_status, deploy_started_at)
     SELECT ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM content_versions WHERE deploy_status = 'in-progress' AND COALESCE(deploy_started_at, published_at) > ?)`,
  )
    .bind(JSON.stringify(result.content), summary, now, user.id, hookConfigured ? "in-progress" : "skipped-local", now, now - DEPLOY_STALE_MS)
    .run();
  if (!inserted.meta?.changes) return inProgress();
  const versionId = inserted.meta.last_row_id;
  await pruneVersions(env);

  const deploy = await triggerDeploy(env);
  if (hookConfigured) await recordDeploy(env, versionId, deploy);

  const labels = CONTENT_MODULES.filter((mod) => changed.includes(mod.key)).map((mod) => mod.label);
  await audit(env, request, {
    actorId: user.id,
    action: "published",
    target: `version:${versionId}`,
    summary: `發布第 ${versionId} 版${labels.length ? `（${labels.join("、")}）` : ""}${summary ? `：${summary}` : ""}；部署：${deploy.status}`,
  });

  const message =
    deploy.status === "in-progress"
      ? "已發布，網站正在重新部署，約需幾分鐘"
      : deploy.status === "skipped-local"
        ? "已發布（本機環境未設定部署，網站不會重新部署）"
        : "已發布，但通知部署失敗，網站尚未更新；請稍後在本頁按「重新部署」";
  return ok({ version: toVersionInfo(await latestVersionRow(env)), message });
}
