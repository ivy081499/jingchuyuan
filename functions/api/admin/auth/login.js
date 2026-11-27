// POST /api/admin/auth/login  { email, password, remember?, turnstileToken? }
import { audit } from "../../../../server/lib/audit.js";
import { fail, getClientIp, normalizeEmail, ok, readJsonBody, str } from "../../../../server/lib/http.js";
import { dummyVerify, PASSWORD_MAX_LENGTH, verifyPassword } from "../../../../server/lib/password.js";
import { createSession, sessionCookie } from "../../../../server/lib/session.js";
import { verifyTurnstile } from "../../../../server/lib/turnstile.js";
import { permissionsFor, ROLES } from "../../../../src/lib/admin/permissions.js";

const MAX_ACCOUNT_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_FAILURES = 20;

const INVALID = () => fail(401, "invalid-credentials", "Email 或密碼錯誤");
const LOCKED = () => fail(423, "locked", "登入失敗次數過多，帳號已暫時鎖定 15 分鐘，請稍後再試或使用忘記密碼");

const recordAttempt = (env, email, ip, success) =>
  env.DB.prepare("INSERT INTO login_attempts (email, ip, at, success) VALUES (?, ?, ?, ?)")
    .bind(email, ip, Date.now(), success ? 1 : 0)
    .run();

export async function onRequestPost({ request, env }) {
  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤");

  const email = normalizeEmail(body.email);
  const password = str(body.password, PASSWORD_MAX_LENGTH);
  const remember = body.remember === true;
  const ip = getClientIp(request);
  const now = Date.now();

  if (!email || !password) return fail(400, "missing-fields", "請輸入 Email 與密碼");

  // Per-IP throttle: 20 failures within 10 minutes.
  const ipFailures = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND success = 0 AND at > ?")
    .bind(ip, now - IP_WINDOW_MS)
    .first("n");
  if (ipFailures >= IP_MAX_FAILURES) {
    await audit(env, request, { action: "login_throttled", target: email, summary: "同一 IP 失敗次數過多" });
    return fail(429, "too-many-attempts", "嘗試次數過多，請 10 分鐘後再試");
  }

  if (!(await verifyTurnstile(env, request, body.turnstileToken))) {
    return fail(400, "turnstile-failed", "機器人驗證未通過，請重新驗證後再試");
  }

  const user = await env.DB.prepare(
    "SELECT id, email, name, role, status, password_hash, password_salt, must_change_password, failed_count, locked_until FROM admin_users WHERE email = ?",
  )
    .bind(email)
    .first();

  // Account lock. Unknown e-mails get the same behaviour (counted from login_attempts)
  // so the lock response does not reveal whether an account exists.
  if (user && user.locked_until && user.locked_until > now) {
    await recordAttempt(env, email, ip, false);
    await audit(env, request, { actorId: user.id, action: "login_locked", target: email });
    return LOCKED();
  }
  if (!user) {
    const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE email = ? AND success = 0 AND at > ?")
      .bind(email, now - LOCK_MS)
      .first("n");
    if (recent >= MAX_ACCOUNT_FAILURES) {
      await recordAttempt(env, email, ip, false);
      return LOCKED();
    }
  }

  const valid = user ? await verifyPassword(password, user.password_hash, user.password_salt) : await dummyVerify(password);

  if (!user || !valid || user.status !== "active") {
    await recordAttempt(env, email, ip, false);
    let lockedNow = false;
    if (user) {
      // One statement, so concurrent wrong passwords cannot all read the same count and skip the lock.
      const counted = await env.DB.prepare(
        `UPDATE admin_users
            SET failed_count = CASE WHEN COALESCE(failed_count, 0) + 1 >= ?1 THEN 0 ELSE COALESCE(failed_count, 0) + 1 END,
                locked_until = CASE WHEN COALESCE(failed_count, 0) + 1 >= ?1 THEN ?2 ELSE locked_until END
          WHERE id = ?3
      RETURNING locked_until`,
      )
        .bind(MAX_ACCOUNT_FAILURES, now + LOCK_MS, user.id)
        .first();
      lockedNow = counted?.locked_until === now + LOCK_MS;
    } else {
      const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE email = ? AND success = 0 AND at > ?")
        .bind(email, now - LOCK_MS)
        .first("n");
      lockedNow = recent >= MAX_ACCOUNT_FAILURES;
    }
    await audit(env, request, {
      actorId: user?.id ?? null,
      action: lockedNow ? "login_failed_locked" : "login_failed",
      target: email,
      summary: user && user.status !== "active" ? "帳號已停用" : null,
    });
    return lockedNow ? LOCKED() : INVALID();
  }

  await env.DB.prepare("UPDATE admin_users SET failed_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?")
    .bind(now, user.id)
    .run();
  await recordAttempt(env, email, ip, true);
  const token = await createSession(env, request, user.id, remember);
  await audit(env, request, { actorId: user.id, action: "login_success", target: email, summary: remember ? "記住我" : null });

  return ok(
    {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        roleLabel: ROLES[user.role] || user.role,
        mustChangePassword: Boolean(user.must_change_password),
      },
      permissions: permissionsFor(user.role),
    },
    { "Set-Cookie": sessionCookie(request, token, remember) },
  );
}
