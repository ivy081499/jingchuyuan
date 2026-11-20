// POST /api/admin/system/import — import a content file into the DRAFTS (spec M18 B; never publishes).
// Body: { mode: "preview" | "apply", file: <exported JSON>, revisions?: { [moduleKey]: number } }
// - preview: validates the file and returns the differences from the current drafts plus their revisions.
// - apply:   needs the revisions from the preview; if any draft was saved since, nothing is written (409).
//            All changed modules are written in one D1 batch (one transaction) whose first statement re-checks
//            every revision, so a save that slips in between the check and the write also aborts the import.
import { audit } from "../../../../server/lib/audit.js";
import { canonicalJson, loadDrafts } from "../../../../server/lib/content.js";
import { diffDrafts } from "../../../../server/lib/diff.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, json, ok, readJsonBody } from "../../../../server/lib/http.js";
import { assembleDrafts } from "../../../../server/lib/publish.js";
import { parseImport } from "../../../../server/lib/site-transfer.js";
import { CONTENT_MODULES } from "../../../../src/lib/content/modules.js";

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const GUARD_KEY = "import_revision_guard";

const conflict = () =>
  fail(409, "revision-conflict", "預覽之後有人修改了草稿。為了不覆蓋對方的修改，這次沒有匯入；請重新選擇檔案預覽差異後再套用。");

export async function onRequestPost(context) {
  const denied = requirePermission(context, "system.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const body = await readJsonBody(request, MAX_IMPORT_BYTES);
  if (!body || !["preview", "apply"].includes(body.mode)) return fail(400, "bad-request", "檔案無法讀取，請確認是 JSON 格式的備份檔（5MB 以內）");

  const parsed = parseImport(body.file);
  if (!parsed.ok) return json({ ok: false, code: "invalid-content", message: parsed.message, issues: parsed.issues || [] }, 400);

  const drafts = await loadDrafts(env);
  const revisions = Object.fromEntries(CONTENT_MODULES.map((mod) => [mod.key, drafts.get(mod.key).revision]));
  const changed = CONTENT_MODULES.filter((mod) => canonicalJson(parsed.modules.get(mod.key).data) !== canonicalJson(drafts.get(mod.key).data));

  if (body.mode === "preview") {
    const modules = diffDrafts(assembleDrafts(drafts), parsed.modules);
    return ok({ modules, changedCount: changed.length, revisions });
  }

  // apply
  const expected = body.revisions;
  if (!expected || typeof expected !== "object" || !CONTENT_MODULES.every((mod) => Number.isInteger(expected[mod.key]))) {
    return fail(400, "bad-request", "請先預覽差異再套用");
  }
  if (CONTENT_MODULES.some((mod) => expected[mod.key] !== revisions[mod.key])) return conflict();
  if (!changed.length) return ok({ importedModules: [], message: "草稿已與匯入的檔案相同，沒有需要更新的內容" });

  const now = Date.now();
  const match = CONTENT_MODULES.map(() => "(module_key = ? AND revision = ?)").join(" OR ");
  try {
    await env.DB.batch([
      // Fails (value NOT NULL) unless every draft still has the previewed revision → the whole batch is rolled back.
      env.DB.prepare(`INSERT INTO system_settings (key, value) SELECT ?, NULL WHERE (SELECT COUNT(*) FROM content_drafts WHERE ${match}) != ?`).bind(
        GUARD_KEY,
        ...CONTENT_MODULES.flatMap((mod) => [mod.key, expected[mod.key]]),
        CONTENT_MODULES.length,
      ),
      ...changed.map((mod) =>
        env.DB.prepare("UPDATE content_drafts SET data = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE module_key = ?").bind(
          JSON.stringify(parsed.modules.get(mod.key).data),
          now,
          user.id,
          mod.key,
        ),
      ),
    ]);
  } catch (error) {
    if (/NOT NULL/i.test(error instanceof Error ? error.message : String(error))) return conflict();
    throw error;
  }

  const labels = changed.map((mod) => mod.label);
  await audit(env, request, {
    actorId: user.id,
    action: "content_imported",
    target: "drafts",
    summary: `匯入內容檔為草稿：${labels.join("、")}`,
  });
  return ok({ importedModules: changed.map((mod) => mod.key), message: `已匯入為草稿（${labels.join("、")}），請到發布頁檢查差異後再發布` });
}
