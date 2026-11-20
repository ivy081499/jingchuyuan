// GET /api/admin/diff — fields that differ between the drafts and the latest published version (spec M16).
import { diffDrafts } from "../../../server/lib/diff.js";
import { requirePermission } from "../../../server/lib/guard.js";
import { ok } from "../../../server/lib/http.js";
import { latestVersionRow, loadPublishState, toVersionInfo } from "../../../server/lib/publish.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "publish");
  if (denied) return denied;
  const { drafts, published } = await loadPublishState(context.env);
  const modules = diffDrafts(published, drafts);
  return ok({
    modules,
    changedCount: modules.length,
    published: toVersionInfo(await latestVersionRow(context.env)),
  });
}
