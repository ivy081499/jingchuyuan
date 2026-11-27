// GET /media/:key — public image from the media library (spec M12, §6).
// Cached for one day (not immutable), so an image moved to the trash stops being served within a day.
// Unknown keys and items in the trash return 404.
// Served images are also kept in the Cloudflare edge cache (Cache API, same one-day lifetime), so repeat views
// skip D1 and R2. Keys are never reused, so a cached copy can only be stale by being trashed, which is the
// same one-day window browsers already have.
import { MEDIA_KEY_PATTERN, mediaContentType } from "../../src/lib/content/media.js";

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

async function serve(context, withBody) {
  const { env, params, request } = context;
  const key = String(params.key);
  if (!MEDIA_KEY_PATTERN.test(key) || !env.DB || !env.MEDIA) return notFound();

  const row = await env.DB.prepare("SELECT trashed_at FROM media WHERE r2_key = ?").bind(key).first();
  if (!row || row.trashed_at != null) return notFound();

  const object = withBody ? await env.MEDIA.get(key) : await env.MEDIA.head(key);
  if (!object) return notFound();

  const headers = new Headers({
    "Content-Type": mediaContentType(key),
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    ETag: object.httpEtag,
  });
  if (request.headers.get("If-None-Match") === object.httpEtag) return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(object.size));
  return new Response(withBody ? object.body : null, { headers });
}

export async function onRequestGet(context) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(new URL(context.request.url).toString(), { method: "GET" });
  const hit = cache ? await cache.match(cacheKey) : null;
  if (hit) {
    if (context.request.headers.get("If-None-Match") === hit.headers.get("ETag")) {
      return new Response(null, { status: 304, headers: hit.headers });
    }
    return hit;
  }
  const response = await serve(context, true);
  if (cache && response.status === 200) context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export const onRequestHead = (context) => serve(context, false);
