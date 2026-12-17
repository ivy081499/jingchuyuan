// Shared middleware for every /api/admin/* request:
// - Origin check on all writes (CSRF; cookies are also SameSite=Strict)
// - resolves the session into context.data.auth
// - requires login except on the public auth endpoints
// - users flagged must_change_password may only reach me / change-password / logout
// - no CORS headers are ever added; responses are no-store
// - signed-in requests start the daily maintenance in the background when it is due (no cron on Pages;
//   contact form submissions and build reads of /api/content start it too)
import { fail } from "../../../server/lib/http.js";
import { runDailyMaintenanceIfDue } from "../../../server/lib/maintenance.js";
import { loadSession } from "../../../server/lib/session.js";

const PUBLIC_PATHS = new Set([
  "/api/admin/auth/login",
  "/api/admin/auth/google/start",
  "/api/admin/auth/google/callback",
  "/api/admin/auth/logout",
  "/api/admin/auth/forgot",
  "/api/admin/auth/reset",
]);
const MUST_CHANGE_ALLOWED = new Set(["/api/admin/me", "/api/admin/auth/change-password", "/api/admin/auth/logout"]);
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  const own = new URL(request.url);
  if (origin === own.origin) return true;

  const configured = String(env.ADMIN_ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured.includes(origin)) return true;

  // Local dev: localhost vs 127.0.0.1 on the same port count as the same site.
  try {
    const other = new URL(origin);
    return LOOPBACK.has(own.hostname) && LOOPBACK.has(other.hostname) && other.port === own.port && other.protocol === own.protocol;
  } catch {
    return false;
  }
}

async function adminMiddleware(context) {
  const { request, env } = context;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");

  try {
    if (!env.DB) return fail(500, "not-configured", "系統尚未設定完成");

    if (!SAFE_METHODS.has(request.method) && !isAllowedOrigin(request, env)) {
      return fail(403, "bad-origin", "請從後台頁面操作");
    }

    const auth = await loadSession(env, request);
    context.data.auth = auth;

    if (!PUBLIC_PATHS.has(path)) {
      if (!auth) return fail(401, "unauthorized", "請先登入");
      if (auth.user.mustChangePassword && !MUST_CHANGE_ALLOWED.has(path)) {
        return fail(403, "must-change-password", "請先變更密碼");
      }
    }
    if (auth && typeof context.waitUntil === "function") context.waitUntil(runDailyMaintenanceIfDue(env));

    const response = await context.next();
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Robots-Tag", "noindex");
    headers.delete("Access-Control-Allow-Origin");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error("admin-api-error", path, error instanceof Error ? error.stack || error.message : String(error));
    return fail(500, "server-error", "系統暫時無法處理，請稍後再試");
  }
}

export const onRequest = [adminMiddleware];
