// GET /api/admin/drafts/:key — one draft module.
// PUT /api/admin/drafts/:key — save it. Body: { revision, data }. The save only
// succeeds when `revision` matches the stored one (optimistic concurrency, spec M16).
import { audit } from "../../../../server/lib/audit.js";
import { loadDrafts, toDraft, validateModuleDraft } from "../../../../server/lib/content.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, json, ok, readJsonBody } from "../../../../server/lib/http.js";
import { findContentModule } from "../../../../src/lib/content/modules.js";

const MAX_DRAFT_BYTES = 512 * 1024;

const draftRow = (env, key) =>
  env.DB.prepare(
    `SELECT d.module_key, d.data, d.revision, d.updated_at, d.updated_by, u.name AS updated_by_name, u.email AS updated_by_email
       FROM content_drafts d LEFT JOIN admin_users u ON u.id = d.updated_by
      WHERE d.module_key = ?`,
  )
    .bind(key)
    .first();

// Permission check + module lookup shared by GET and PUT.
function resolveModule(context) {
  const denied = requirePermission(context, "content.edit");
  if (denied) return { denied };
  const mod = findContentModule(String(context.params.key));
  if (!mod) return { denied: fail(404, "not-found", "找不到這個內容模組") };
  const moduleDenied = requirePermission(context, mod.permission);
  if (moduleDenied) return { denied: moduleDenied };
  return { mod };
}

export async function onRequestGet(context) {
  const { denied, mod } = resolveModule(context);
  if (denied) return denied;
  const drafts = await loadDrafts(context.env);
  return ok({ draft: { ...drafts.get(mod.key), label: mod.label } });
}

export async function onRequestPut(context) {
  const { denied, mod } = resolveModule(context);
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const body = await readJsonBody(request, MAX_DRAFT_BYTES);
  if (!body || !Number.isInteger(body.revision) || !("data" in body)) {
    return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  }

  const drafts = await loadDrafts(env);
  const current = drafts.get(mod.key);
  if (current.revision !== body.revision) return conflict(current);

  const result = validateModuleDraft(mod, body.data, drafts);
  if (!result.ok) {
    return json({ ok: false, code: "invalid-content", message: "內容有誤，請依提示修正後再儲存", issues: result.issues }, 400);
  }

  const now = Date.now();
  const update = await env.DB.prepare(
    "UPDATE content_drafts SET data = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE module_key = ? AND revision = ?",
  )
    .bind(JSON.stringify(result.data), now, user.id, mod.key, body.revision)
    .run();
  if (!update.meta?.changes) {
    // Someone saved between our read and write.
    return conflict(toDraft(await draftRow(env, mod.key)));
  }

  await audit(env, request, {
    actorId: user.id,
    action: "draft_saved",
    target: `draft:${mod.key}`,
    summary: `儲存草稿：${mod.label}（第 ${body.revision + 1} 版）`,
  });

  return ok({ draft: toDraft(await draftRow(env, mod.key)), message: "已儲存草稿" });
}

function conflict(current) {
  const who = current.updatedBy?.name ? `「${current.updatedBy.name}」` : "其他人";
  return json(
    {
      ok: false,
      code: "revision-conflict",
      message: `這份內容剛被${who}修改過。為了不覆蓋對方的修改，這次沒有儲存；請重新載入最新內容後再編輯。`,
      current: { revision: current.revision, updatedAt: current.updatedAt, updatedBy: current.updatedBy },
    },
    409,
  );
}
