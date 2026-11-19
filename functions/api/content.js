// GET /api/content — published site content (spec §6, used by `astro build` via
// CONTENT_API_URL). Latest content_versions row, or the seed content when nothing
// has been published yet. Public; always revalidated so a build right after
// publishing never gets stale content.
import { getPublishedContent } from "../../server/lib/content.js";
import { fail, json } from "../../server/lib/http.js";
import { sha256Hex } from "../../server/lib/password.js";

const CACHE_CONTROL = "public, max-age=0, must-revalidate";

export async function onRequestGet({ env, request }) {
  if (!env.DB) return fail(500, "not-configured", "系統尚未設定完成");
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
