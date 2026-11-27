// GET /api/content — published site content (spec §6, used by `astro build` via
// CONTENT_API_URL). Latest content_versions row, or the seed content when nothing
// has been published yet. The snapshot also holds hidden items (unconsented
// testimonials, hidden phone, draft / archived pages), so it needs
// `Authorization: Bearer <CONTENT_API_TOKEN>`; without that secret only localhost may read it.
// Never cached by shared caches; always revalidated so a build right after publishing never gets stale content.
import { getPublishedContent } from "../../server/lib/content.js";
import { runDailyMaintenanceIfDue } from "../../server/lib/maintenance.js";
import { fail, isLocalRequest, json } from "../../server/lib/http.js";
import { sha256Hex, timingSafeEqual } from "../../server/lib/password.js";

const CACHE_CONTROL = "private, max-age=0, must-revalidate";

async function authorized(env, request) {
  const secret = String(env.CONTENT_API_TOKEN || "");
  if (!secret) return isLocalRequest(request);
  const match = /^Bearer (.+)$/.exec(request.headers.get("Authorization") || "");
  if (!match) return false;
  const encode = (value) => new TextEncoder().encode(value);
  return timingSafeEqual(encode(await sha256Hex(match[1])), encode(await sha256Hex(secret)));
}

export async function onRequestGet({ env, request, waitUntil }) {
  if (!env.DB) return fail(500, "not-configured", "系統尚未設定完成");
  if (!(await authorized(env, request))) return fail(401, "unauthorized", "需要授權才能讀取網站內容");
  // No cron on Pages: every build (publish) also starts the daily retention cleanup when it is due.
  if (typeof waitUntil === "function") waitUntil(runDailyMaintenanceIfDue(env));
  try {
    const { content, version } = await getPublishedContent(env);
    const body = JSON.stringify({ ok: true, version, data: content });
    const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
    const headers = { "Cache-Control": CACHE_CONTROL, ETag: etag, "X-Content-Type-Options": "nosniff" };

    if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });
  } catch (error) {
    console.error("content-api-error", error instanceof Error ? error.message : String(error));
    return json({ ok: false, code: "server-error", message: "系統暫時無法處理，請稍後再試" }, 500);
  }
}
