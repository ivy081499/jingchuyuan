// GET    /api/admin/media/:id — one item with the places that use it.
// PATCH  /api/admin/media/:id — change alt / filename. Body: { alt?, filename? }.
// DELETE /api/admin/media/:id — move to the trash. Refused (409 + locations) while any draft or the
//        latest published version still uses it (spec M12). Purged for good after 30 days.
import { audit } from "../../../../server/lib/audit.js";
import { getAuth } from "../../../../server/lib/guard.js";
import { fail, json, ok, readJsonBody } from "../../../../server/lib/http.js";
import {
  cleanFilename,
  findReferences,
  getMediaRow,
  loadMediaItem,
  loadReferenceSources,
  MEDIA_ALT_MAX,
  MEDIA_FILENAME_MAX,
  toMediaItem,
} from "../../../../server/lib/media.js";

export async function onRequestGet(context) {
  const { denied, row } = await loadMediaItem(context, "media.view");
  if (denied) return denied;
  const references = findReferences(await loadReferenceSources(context.env), row.r2_key);
  return ok({ item: toMediaItem(row), references });
}

export async function onRequestPatch(context) {
  const { denied, row } = await loadMediaItem(context, "media.edit");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  let { alt, filename } = row;
  if ("alt" in body) {
    if (typeof body.alt !== "string" || !body.alt.trim()) return fail(400, "alt-required", "請填寫圖片說明文字（替代文字）");
    if (body.alt.trim().length > MEDIA_ALT_MAX) return fail(400, "alt-too-long", `圖片說明文字最多 ${MEDIA_ALT_MAX} 字`);
    alt = body.alt.trim();
  }
  if ("filename" in body) {
    if (typeof body.filename !== "string" || !body.filename.trim()) return fail(400, "filename-required", "請填寫檔名");
    if (body.filename.trim().length > MEDIA_FILENAME_MAX) return fail(400, "filename-too-long", `檔名最多 ${MEDIA_FILENAME_MAX} 字`);
    filename = cleanFilename(body.filename);
  }

  await env.DB.prepare("UPDATE media SET alt = ?, filename = ? WHERE id = ?").bind(alt, filename, row.id).run();
  const changes = [alt !== row.alt && "說明文字", filename !== row.filename && "檔名"].filter(Boolean);
  if (changes.length) {
    await audit(env, request, {
      actorId: user.id,
      action: "media_updated",
      target: `media:${row.id}`,
      summary: `修改圖片${changes.join("、")}：${filename}`,
    });
  }
  return ok({ item: toMediaItem(await getMediaRow(env, row.id)), message: "已儲存" });
}

export async function onRequestDelete(context) {
  const { denied, row } = await loadMediaItem(context, "media.edit");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);
  if (row.trashed_at != null) return ok({ item: toMediaItem(row), message: "已在回收區" });

  const references = findReferences(await loadReferenceSources(env), row.r2_key);
  if (references.length) {
    return json(
      {
        ok: false,
        code: "in-use",
        message: "這張圖片還在使用中，請先到以下位置換掉圖片並儲存，再刪除。",
        references,
      },
      409,
    );
  }

  await env.DB.prepare("UPDATE media SET trashed_at = ? WHERE id = ? AND trashed_at IS NULL").bind(Date.now(), row.id).run();
  // Drop the edge-cached copy of /media/<key> (this data center; others expire within a day, like browsers).
  if (typeof caches !== "undefined") {
    await caches.default.delete(new Request(new URL(`/media/${row.r2_key}`, request.url).toString(), { method: "GET" })).catch(() => false);
  }
  await audit(env, request, {
    actorId: user.id,
    action: "media_trashed",
    target: `media:${row.id}`,
    summary: `圖片移到回收區：${row.filename}`,
  });
  return ok({ item: toMediaItem(await getMediaRow(env, row.id)), message: "已移到回收區，30 天後永久刪除" });
}
