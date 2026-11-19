// GET /api/admin/media/:id/file — the image itself for admin previews, also while it is in the trash
// (the public /media/:key URL returns 404 for trashed items). Never cached (admin middleware).
import { fail } from "../../../../../server/lib/http.js";
import { loadMediaItem, mediaContentType } from "../../../../../server/lib/media.js";

export async function onRequestGet(context) {
  const { denied, row } = await loadMediaItem(context, "media.view");
  if (denied) return denied;
  const object = await context.env.MEDIA?.get(row.r2_key);
  if (!object) return fail(404, "not-found", "找不到圖片檔案");
  return new Response(object.body, {
    headers: { "Content-Type": mediaContentType(row.r2_key), "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" },
  });
}
