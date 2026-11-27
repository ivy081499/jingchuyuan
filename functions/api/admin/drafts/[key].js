// GET /api/admin/drafts/:key — one draft module, plus the same module as currently published (`published`).
// PUT /api/admin/drafts/:key — save it. Body: { revision, data, discard? }. The save only
// succeeds when `revision` matches the stored one (optimistic concurrency, spec M16).
// `discard: true` = 「放棄草稿」: only recorded as such when `data` equals the published module.
import { audit } from "../../../../server/lib/audit.js";
import { canonicalJson, getPublishedContent, loadDrafts, normalizeContent, toDraft, validateModuleDraft } from "../../../../server/lib/content.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, json, ok, readJsonBody } from "../../../../server/lib/http.js";
import { redirectsAfterSlugChanges } from "../../../../src/lib/content/custom-pages.js";
import { findContentModule, moduleSlice } from "../../../../src/lib/content/modules.js";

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
  const published = moduleSlice(mod, normalizeContent((await getPublishedContent(context.env)).content));
  return ok({ draft: { ...drafts.get(mod.key), label: mod.label }, published });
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

  // M08: renaming a custom page that is live on the website (latest published version) also adds "old → new" to the redirects (seo draft), in the same save.
  const seoDraft = drafts.get("seo");
  const rename =
    mod.key === "custom_pages" && Array.isArray(body.data?.customPages)
      ? redirectsAfterSlugChanges(
          current.data.customPages,
          body.data.customPages.filter((p) => p && typeof p === "object"),
          seoDraft.data.redirects,
          normalizeContent((await getPublishedContent(env)).content).customPages || [],
        )
      : { redirects: seoDraft.data.redirects, added: [] };
  // Renaming back to the live slug removes an automatic redirect without adding one: the seo draft changes too.
  const seoChanged = canonicalJson(rename.redirects) !== canonicalJson(seoDraft.data.redirects);
  const validationDrafts = seoChanged
    ? new Map([...drafts, ["seo", { ...seoDraft, data: { ...seoDraft.data, redirects: rename.redirects } }]])
    : drafts;

  const result = validateModuleDraft(mod, body.data, validationDrafts);
  if (!result.ok) {
    return json({ ok: false, code: "invalid-content", message: "內容有誤，請依提示修正後再儲存", issues: result.issues }, 400);
  }

  const now = Date.now();
  const saveDraft = env.DB.prepare(
    "UPDATE content_drafts SET data = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE module_key = ? AND revision = ?",
  ).bind(JSON.stringify(result.data), now, user.id, mod.key, body.revision);

  let update;
  if (seoChanged) {
    // Both drafts change together or not at all (D1 batch = one transaction): the seo update requires the
    // custom_pages revision we validated against, and the custom_pages update requires the seo update.
    const seoData = validationDrafts.get("seo").data;
    const [seoUpdate, pagesUpdate] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE content_drafts SET data = ?, revision = revision + 1, updated_at = ?, updated_by = ?
          WHERE module_key = 'seo' AND revision = ? AND (SELECT revision FROM content_drafts WHERE module_key = ?) = ?`,
      ).bind(JSON.stringify(seoData), now, user.id, seoDraft.revision, mod.key, body.revision),
      env.DB.prepare(
        `UPDATE content_drafts SET data = ?, revision = revision + 1, updated_at = ?, updated_by = ?
          WHERE module_key = ? AND revision = ?
            AND EXISTS (SELECT 1 FROM content_drafts WHERE module_key = 'seo' AND revision = ? AND updated_at = ? AND updated_by = ?)`,
      ).bind(JSON.stringify(result.data), now, user.id, mod.key, body.revision, seoDraft.revision + 1, now, user.id),
    ]);
    update = seoUpdate.meta?.changes ? pagesUpdate : seoUpdate;
  } else {
    update = await saveDraft.run();
  }
  if (!update.meta?.changes) {
    // Someone saved between our read and write.
    return conflict(toDraft(await draftRow(env, mod.key)));
  }

  const discarded =
    body.discard === true &&
    canonicalJson(result.data) === canonicalJson(moduleSlice(mod, normalizeContent((await getPublishedContent(env)).content)));
  await audit(env, request, {
    actorId: user.id,
    action: "draft_saved",
    target: `draft:${mod.key}`,
    summary: discarded
      ? `放棄草稿，恢復為線上內容：${mod.label}（第 ${body.revision + 1} 版）`
      : `儲存草稿：${mod.label}（第 ${body.revision + 1} 版）`,
  });
  const redirectText = rename.added.map((r) => `${r.from} → ${r.to}`).join("、");
  if (seoChanged) {
    await audit(env, request, {
      actorId: user.id,
      action: "draft_saved",
      target: "draft:seo",
      summary: rename.added.length
        ? `自訂頁面改網址，自動新增轉址：${redirectText}（第 ${seoDraft.revision + 1} 版）`
        : `自訂頁面改回線上網址，更新自動轉址（第 ${seoDraft.revision + 1} 版）`,
    });
  }

  return ok({
    draft: toDraft(await draftRow(env, mod.key)),
    message: discarded
      ? "已恢復成網站上目前的內容"
      : rename.added.length
        ? `已儲存草稿，並自動新增轉址：${redirectText}`
        : seoChanged
          ? "已儲存草稿，並更新了「SEO 與轉址」中的自動轉址"
          : "已儲存草稿",
    addedRedirects: rename.added,
  });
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
