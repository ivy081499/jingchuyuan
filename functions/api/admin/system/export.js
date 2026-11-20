// GET /api/admin/system/export — download the whole site content (latest published + drafts) as JSON (spec M18 B).
import { audit } from "../../../../server/lib/audit.js";
import { loadDrafts } from "../../../../server/lib/content.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { buildExport } from "../../../../server/lib/site-transfer.js";

// e.g. 20261120-0931 (Taiwan time)
const stamp = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");

export async function onRequestGet(context) {
  const denied = requirePermission(context, "system.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const now = Date.now();
  const file = await buildExport(env, await loadDrafts(env), now);
  await audit(env, request, {
    actorId: user.id,
    action: "content_exported",
    target: "system",
    summary: `匯出全站內容備份（線上${file.published.versionId ? `第 ${file.published.versionId} 版` : "初始內容"}＋草稿）`,
  });
  return new Response(JSON.stringify(file, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="jingchuyuan-content-${stamp(now)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
