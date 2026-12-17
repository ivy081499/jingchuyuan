import { audit } from "./audit.js";
import { fail } from "./http.js";
import { createSession, sessionCookie } from "./session.js";

const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_FAILURES = 20;


export const recordAttempt = (env, email, ip, success) =>
  env.DB.prepare("INSERT INTO login_attempts (email, ip, at, success) VALUES (?, ?, ?, ?)")
    .bind(email, ip, Date.now(), success ? 1 : 0)
    .run();

export async function throttle(env, request, email, ip, now) {
  // Per-IP throttle: 20 failures within 10 minutes.
  const ipFailures = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND success = 0 AND at > ?")
    .bind(ip, now - IP_WINDOW_MS)
    .first("n");
  if (ipFailures >= IP_MAX_FAILURES) {
    await audit(env, request, { action: "login_throttled", target: email, summary: "同一 IP 失敗次數過多" });
    return fail(429, "too-many-attempts", "嘗試次數過多，請 10 分鐘後再試");
  }

}

export async function finishLogin(env, request, user, ip, remember, summary) {
  const { email } = user;
  const now = Date.now();
  await env.DB.prepare("UPDATE admin_users SET failed_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?")
    .bind(now, user.id)
    .run();
  await recordAttempt(env, email, ip, true);
  const token = await createSession(env, request, user.id, remember);
  await audit(env, request, { actorId: user.id, action: "login_success", target: email, summary });

  return sessionCookie(request, token, remember);
}
