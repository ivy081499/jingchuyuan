// POST /api/admin/versions/:id/restore — copy a published version into the drafts (spec M16 還原).
// Does not publish. Every module that changes gets its revision bumped, so an editor with the old
// draft open gets the usual "已被他人修改" conflict instead of overwriting the restored content.
import { audit } from "../../../../../server/lib/audit.js";
import { canonicalJson, loadDrafts } from "../../../../../server/lib/content.js";
import { getAuth, requirePermission } from "../../../../../server/lib/guard.js";
import { fail, ok } from "../../../../../server/lib/http.js";
import { CONTENT_MODULES, moduleSlice } from "../../../../../src/lib/content/modules.js";
import { siteContentSchema } from "../../../../../src/lib/content/schema.js";

export async function onRequestPost(context) {
  const denied = requirePermission(context, "publish");
  if (denied) return denied;
  const { env, request, params } = context;
  const { user } = getAuth(context);

  const id = Number(params.id);
  const row = Number.isSafeInteger(id) && id > 0 ? await env.DB.prepare("SELECT id, data FROM content_versions WHERE id = ?").bind(id).first() : null;
  if (!row) return fail(404, "not-found", "找不到這個版本，可能已超過保留的 50 個版本");

  const parsed = siteContentSchema.safeParse(JSON.parse(row.data));
  if (!parsed.success) return fail(409, "version-invalid", "這個版本不符合目前的內容規則，無法還原");

  const drafts = await loadDrafts(env);
  const now = Date.now();
  const changed = CONTENT_MODULES.filter((mod) => canonicalJson(moduleSlice(mod, parsed.data)) !== canonicalJson(drafts.get(mod.key).data));
  if (changed.length) {
    await env.DB.batch(
      changed.map((mod) =>
        env.DB.prepare("UPDATE content_drafts SET data = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE module_key = ?").bind(
          JSON.stringify(moduleSlice(mod, parsed.data)),
          now,
          user.id,
          mod.key,
        ),
      ),
    );
  }

  const labels = changed.map((mod) => mod.label);
  await audit(env, request, {
    actorId: user.id,
    action: "version_restored",
    target: `version:${id}`,
    summary: `將第 ${id} 版還原為草稿${labels.length ? `（${labels.join("、")}）` : "（草稿已與該版相同）"}`,
  });
  return ok({
    restoredModules: changed.map((mod) => mod.key),
    message: changed.length ? `已將第 ${id} 版還原為草稿，請檢查差異後再發布` : `草稿已與第 ${id} 版相同`,
  });
}
