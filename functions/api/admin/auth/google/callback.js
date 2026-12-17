import { config, exchange, flowCookie, verifiedEmail } from "../../../../../server/lib/google.js";
import { finishLogin, recordAttempt, throttle } from "../../../../../server/lib/login.js";
import { getClientIp } from "../../../../../server/lib/http.js";
import { audit } from "../../../../../server/lib/audit.js";

function back(error, cookie) {
  const headers = new Headers({
    Location: "/admin/" + (error ? "?google=" + error : ""),
    "Set-Cookie": flowCookie(), "Referrer-Policy": "no-referrer",
  });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const settings = config(env, url);
  const flow = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-jcy_google=([^;]+)/)?.[1];
  const [state, verifier, issued] = (flow || "").split(".");
  const now = Date.now();
  const code = url.searchParams.get("code");
  if (!settings || !code || !state || state !== url.searchParams.get("state")
    || !verifier || !(issued <= now && issued > now - 600000)) return back("failed");

  const ip = getClientIp(request);
  try {
    if (await throttle(env, request, "google", ip, now)) return back("limited");
    const email = verifiedEmail(await exchange(settings, url, code, verifier), settings.id);
    const user = email && await env.DB.prepare(
      "SELECT id, email, status, locked_until FROM admin_users WHERE email = ? COLLATE NOCASE",
    ).bind(email).first();
    if (!user || user.status !== "active" || user.locked_until > now) {
      await recordAttempt(env, email || "google", ip, false);
      await audit(env, request, { actorId: user?.id ?? null, action: "login_failed", summary: "Google 登入失敗" });
      return back(email ? "denied" : "failed");
    }
    return back(null, await finishLogin(env, request, user, ip, false, "Google 登入"));
  } catch {
    console.error("google-login-error");
    return back("failed");
  }
}
