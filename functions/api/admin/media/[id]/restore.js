// POST /api/admin/media/:id/restore — take an item back out of the trash.
import { audit } from "../../../../../server/lib/audit.js";
import { getAuth } from "../../../../../server/lib/guard.js";
import { ok } from "../../../../../server/lib/http.js";
import { getMediaRow, loadMediaItem, toMediaItem } from "../../../../../server/lib/media.js";

export async function onRequestPost(context) {
  const { denied, row } = await loadMediaItem(context, "media.edit");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);
  if (row.trashed_at == null) return ok({ item: toMediaItem(row), message: "這張圖片不在回收區" });

  await env.DB.prepare("UPDATE media SET trashed_at = NULL WHERE id = ?").bind(row.id).run();
  await audit(env, request, {
    actorId: user.id,
    action: "media_restored",
    target: `media:${row.id}`,
    summary: `從回收區還原圖片：${row.filename}`,
  });
  return ok({ item: toMediaItem(await getMediaRow(env, row.id)), message: "已還原" });
}
