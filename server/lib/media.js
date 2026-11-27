// Media library (spec M12): R2 objects + `media` rows, reference checks, trash purge.
import { audit } from "./audit.js";
import { requirePermission } from "./guard.js";
import { fail } from "./http.js";
import { getPublishedContent, loadDrafts } from "./content.js";
import { CONTENT_MODULES } from "../../src/lib/content/modules.js";
import { MEDIA_KEY_PATTERN, mediaContentType, mediaKeyFromUrl, mediaUrl } from "../../src/lib/content/media.js";
import { parseJpeg } from "./jpeg.js";
import { parseWebp } from "./webp.js";

export { MEDIA_KEY_PATTERN, mediaContentType, mediaUrl };

export const MEDIA_MAX_BYTES = 2 * 1024 * 1024;
export const MEDIA_ALT_MAX = 120;
export const MEDIA_FILENAME_MAX = 120;
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** New random object key, e.g. "mb2x9k1c-3f9a2b7c.webp" (never reused). `ext` is "webp" or "jpg". */
export const newMediaKey = (ext = "webp") => `${Date.now().toString(36)}-${hex(crypto.getRandomValues(new Uint8Array(5)))}.${ext}`;

/**
 * Checks the real file header: WebP, or JPEG (fallback for browsers that cannot encode WebP).
 * @returns {{ width: number, height: number, ext: "webp" | "jpg", contentType: string } | null}
 */
export function detectImage(bytes) {
  const webp = parseWebp(bytes);
  if (webp) return { ...webp, ext: "webp", contentType: "image/webp" };
  const jpeg = parseJpeg(bytes);
  if (jpeg) return { ...jpeg, ext: "jpg", contentType: "image/jpeg" };
  return null;
}

/** Display file name: last path segment, no control characters, at most 120 chars. */
export function cleanFilename(value) {
  const name = String(value ?? "")
    .split(/[\\/]/)
    .pop()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return name.slice(0, MEDIA_FILENAME_MAX) || "image.webp";
}

export const MEDIA_SELECT = `SELECT m.id, m.r2_key, m.filename, m.alt, m.width, m.height, m.bytes, m.uploaded_by, m.created_at, m.trashed_at,
       u.name AS uploader_name, u.email AS uploader_email
  FROM media m LEFT JOIN admin_users u ON u.id = m.uploaded_by`;

export function toMediaItem(row) {
  return {
    id: row.id,
    key: row.r2_key,
    url: mediaUrl(row.r2_key),
    filename: row.filename,
    alt: row.alt,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    uploadedBy: row.uploaded_by == null ? null : { id: row.uploaded_by, name: row.uploader_name || row.uploader_email || "" },
    createdAt: row.created_at,
    trashedAt: row.trashed_at,
    purgeAfter: row.trashed_at == null ? null : row.trashed_at + TRASH_RETENTION_MS,
  };
}

export const getMediaRow = (env, id) => env.DB.prepare(`${MEDIA_SELECT} WHERE m.id = ?`).bind(id).first();

/** Permission check + row lookup for /api/admin/media/:id handlers. */
export async function loadMediaItem(context, permission) {
  const denied = requirePermission(context, permission);
  if (denied) return { denied };
  const id = Number(context.params.id);
  const row = Number.isSafeInteger(id) && id > 0 ? await getMediaRow(context.env, id) : null;
  if (!row) return { denied: fail(404, "not-found", "找不到這張圖片，可能已被永久刪除") };
  return { row };
}

// ---------- reference check ----------

const PAGE_NAMES = { home: "首頁", service: "服務方案", about: "關於", faq: "常見問題", contact: "聯絡", notFound: "404 頁" };
const TOP_NAMES = {
  site: "全站設定",
  pages: "頁面內容",
  customPages: "自訂頁面",
  services: "服務項目",
  seo: "SEO",
  redirects: "轉址",
  nav: "選單",
  footerNav: "頁尾選單",
  faqs: "常見問題",
  testimonials: "心得回饋",
  contactForm: "表單文字",
};

// Readable location for a JSON path inside the whole-site content, e.g. "自訂頁面「價目表」› blocks.2.image".
function describePath(content, path) {
  const [top, second, ...rest] = path;
  const head = TOP_NAMES[top] || String(top);
  const list = content?.[top];
  if (Array.isArray(list) && typeof second === "number") {
    const item = list[second] || {};
    const name = item.title || item.name || item.id || `第 ${second + 1} 項`;
    return [`${head}「${name}」`, rest.join(".")].filter(Boolean).join(" › ");
  }
  if ((top === "pages" || top === "seo") && typeof second === "string") {
    return [`${head}「${PAGE_NAMES[second] || second}」`, rest.join(".")].filter(Boolean).join(" › ");
  }
  return [head, [second, ...rest].filter((p) => p !== undefined).join(".")].filter(Boolean).join(" › ");
}

function collectPaths(value, matches, path, out) {
  if (typeof value === "string") {
    if (matches(value)) out.push(path);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => collectPaths(item, matches, [...path, index], out));
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) collectPaths(item, matches, [...path, key], out);
  }
  return out;
}

/** Every draft module plus the latest published version: the content that may still reach the site. */
export async function loadReferenceSources(env) {
  const drafts = await loadDrafts(env);
  const sources = CONTENT_MODULES.map((mod) => ({ kind: "draft", data: drafts.get(mod.key)?.data ?? {} }));
  const published = await getPublishedContent(env);
  if (published.version) sources.push({ kind: "published", data: published.content });
  return sources;
}

/** @returns {{ source: "draft" | "published", location: string }[]} */
export function findReferences(sources, key) {
  const url = mediaUrl(key);
  const matches = (value) => value === url || value.startsWith(`${url}?`) || value.startsWith(`${url}#`);
  const found = [];
  const seen = new Set();
  for (const { kind, data } of sources) {
    for (const path of collectPaths(data, matches, [], [])) {
      const location = `${kind === "draft" ? "草稿" : "線上版本"}：${describePath(data, path)}`;
      if (!seen.has(location)) {
        seen.add(location);
        found.push({ source: kind, location });
      }
    }
  }
  return found;
}

/**
 * "/media/<key>" images in a whole-site content object that the website could not show: no longer in the
 * library (purged after 30 days in the trash) or currently in the trash. Used before publishing, e.g. after
 * restoring an old version or importing a backup.
 * @returns {Promise<{ path: (string | number)[], location: string, reason: "missing" | "trashed" }[]>}
 */
export async function unavailableMediaReferences(env, content) {
  const refs = collectPaths(content, (value) => mediaKeyFromUrl(value) !== null, [], []).map((path) => ({
    path,
    key: mediaKeyFromUrl(path.reduce((value, part) => value?.[part], content)),
  }));
  if (!refs.length) return [];
  const keys = [...new Set(refs.map((ref) => ref.key))];
  const state = new Map();
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50);
    const { results } = await env.DB.prepare(`SELECT r2_key, trashed_at FROM media WHERE r2_key IN (${chunk.map(() => "?").join(",")})`)
      .bind(...chunk)
      .all();
    for (const row of results) state.set(row.r2_key, row.trashed_at == null ? "ok" : "trashed");
  }
  return refs
    .filter((ref) => state.get(ref.key) !== "ok")
    .map((ref) => ({ path: ref.path, location: describePath(content, ref.path), reason: state.has(ref.key) ? "trashed" : "missing" }));
}

// ---------- purge ----------

/**
 * Permanently deletes media trashed more than 30 days ago (R2 object + row). Items that are
 * referenced again (e.g. a restored draft) are skipped. Meant for a scheduled job.
 * @returns {Promise<{ purged: string[], skipped: string[] }>}
 */
export async function purgeTrashedMedia(env, { now = Date.now(), request = null } = {}) {
  const { results } = await env.DB.prepare("SELECT id, r2_key, filename FROM media WHERE trashed_at IS NOT NULL AND trashed_at <= ? ORDER BY id")
    .bind(now - TRASH_RETENTION_MS)
    .all();
  const purged = [];
  const skipped = [];
  if (!results.length) return { purged, skipped };

  const sources = await loadReferenceSources(env);
  for (const row of results) {
    if (findReferences(sources, row.r2_key).length) {
      skipped.push(row.r2_key);
      continue;
    }
    await env.MEDIA.delete(row.r2_key);
    const res = await env.DB.prepare("DELETE FROM media WHERE id = ? AND trashed_at IS NOT NULL").bind(row.id).run();
    if (res.meta?.changes) {
      purged.push(row.r2_key);
      await audit(env, request, { action: "media_purged", target: `media:${row.id}`, summary: `回收區超過 30 天，永久刪除圖片：${row.filename}` });
    }
  }
  return { purged, skipped };
}
