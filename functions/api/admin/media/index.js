// GET  /api/admin/media?q=&page=&trashed=1 — library list (spec M12), newest first, 24 per page.
// POST /api/admin/media — upload (multipart: file, alt, filename). The browser already compressed it to
// WebP (JPEG where the browser cannot encode WebP); the API checks the real file header, size (≤ 2MB) and alt again.
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, ok } from "../../../../server/lib/http.js";
import {
  cleanFilename,
  detectImage,
  getMediaRow,
  MEDIA_ALT_MAX,
  MEDIA_MAX_BYTES,
  MEDIA_SELECT,
  newMediaKey,
  toMediaItem,
} from "../../../../server/lib/media.js";

const PAGE_SIZE = 24;
const MULTIPART_OVERHEAD = 64 * 1024;

export async function onRequestGet(context) {
  const denied = requirePermission(context, "media.view");
  if (denied) return denied;
  const { env, request } = context;
  const params = new URL(request.url).searchParams;
  const trashed = params.get("trashed") === "1";
  const q = (params.get("q") || "").trim().slice(0, 100);
  const page = Math.max(1, Math.min(10000, Number.parseInt(params.get("page") || "1", 10) || 1));

  const where = [trashed ? "m.trashed_at IS NOT NULL" : "m.trashed_at IS NULL"];
  const binds = [];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(m.filename LIKE ? ESCAPE '\\' OR m.alt LIKE ? ESCAPE '\\')");
    binds.push(like, like);
  }
  const whereSql = `WHERE ${where.join(" AND ")}`;
  const [{ n }, { results }] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM media m ${whereSql}`).bind(...binds).first(),
    env.DB.prepare(`${MEDIA_SELECT} ${whereSql} ORDER BY ${trashed ? "m.trashed_at" : "m.created_at"} DESC, m.id DESC LIMIT ? OFFSET ?`)
      .bind(...binds, PAGE_SIZE, (page - 1) * PAGE_SIZE)
      .all(),
  ]);
  return ok({ items: results.map(toMediaItem), total: n, page, pageSize: PAGE_SIZE });
}

export async function onRequestPost(context) {
  const denied = requirePermission(context, "media.edit");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);
  if (!env.MEDIA) return fail(500, "not-configured", "圖片儲存空間尚未設定");

  const tooLarge = () => fail(400, "too-large", "圖片壓縮後超過 2MB，請換一張較小的圖片");
  if (Number(request.headers.get("Content-Length") || 0) > MEDIA_MAX_BYTES + MULTIPART_OVERHEAD) return tooLarge();
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("multipart/form-data")) {
    return fail(400, "bad-request", "上傳格式錯誤，請重新整理頁面後再試");
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "bad-request", "上傳格式錯誤，請重新整理頁面後再試");
  }
  const file = form.get("file");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") return fail(400, "no-file", "請選擇要上傳的圖片");

  const altValue = form.get("alt");
  const alt = typeof altValue === "string" ? altValue.trim() : "";
  if (!alt) return fail(400, "alt-required", "請填寫圖片說明文字（替代文字）");
  if (alt.length > MEDIA_ALT_MAX) return fail(400, "alt-too-long", `圖片說明文字最多 ${MEDIA_ALT_MAX} 字`);

  if (file.size > MEDIA_MAX_BYTES) return tooLarge();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MEDIA_MAX_BYTES) return tooLarge();
  const info = detectImage(bytes);
  if (!info) return fail(400, "bad-image", "檔案不是有效的 WebP 或 JPEG 圖片，請重新選擇圖片上傳");

  const filenameValue = form.get("filename");
  const filename = cleanFilename(typeof filenameValue === "string" && filenameValue.trim() ? filenameValue : file.name);
  const key = newMediaKey(info.ext);
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: info.contentType } });

  let inserted;
  try {
    inserted = await env.DB.prepare(
      "INSERT INTO media (r2_key, filename, alt, width, height, bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(key, filename, alt, info.width, info.height, bytes.length, user.id, Date.now())
      .run();
  } catch (error) {
    await env.MEDIA.delete(key); // no orphan object without a row
    throw error;
  }
  const id = inserted.meta.last_row_id;
  await audit(env, request, {
    actorId: user.id,
    action: "media_uploaded",
    target: `media:${id}`,
    summary: `上傳圖片：${filename}（${info.width}×${info.height}）`,
  });
  return ok({ item: toMediaItem(await getMediaRow(env, id)), message: "已上傳" });
}
