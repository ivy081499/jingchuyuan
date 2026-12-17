// POST /api/admin/auth/forgot  { email, turnstileToken? }
// Always answers with the same message, whether or not the e-mail exists. The account lookup, link and
// e-mail run in the background (waitUntil), so the response time does not tell whether the account exists.
import { audit } from "../../../../server/lib/audit.js";
import { fail, getClientIp, normalizeEmail, ok, readJsonBody } from "../../../../server/lib/http.js";
import { escapeHtml, sendMail } from "../../../../server/lib/mail.js";
import { randomToken, sha256Hex } from "../../../../server/lib/password.js";
import { verifyTurnstile } from "../../../../server/lib/turnstile.js";

const RESET_TTL_MS = 30 * 60 * 1000;
const PER_USER_COOLDOWN_MS = 60 * 1000;
const IP_WINDOW_MS = 60 * 60 * 1000;
const IP_MAX_REQUESTS = 10;
const MESSAGE = "如果這個 Email 有後台帳號，我們已寄出重設密碼連結，請在 30 分鐘內使用。";

export async function onRequestPost({ request, env, waitUntil }) {
  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤");
  const email = normalizeEmail(body.email);
  if (!email) return fail(400, "missing-fields", "請輸入 Email");

  if (!(await verifyTurnstile(env, request, body.turnstileToken))) {
    return fail(400, "turnstile-failed", "機器人驗證未通過，請重新驗證後再試");
  }

  const now = Date.now();
  const ipRequests = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'password_reset_requested' AND ip = ? AND at > ?")
    .bind(getClientIp(request), now - IP_WINDOW_MS)
    .first("n");
  await audit(env, request, { action: "password_reset_requested", target: email });
  if (ipRequests >= IP_MAX_REQUESTS) return ok({ message: MESSAGE });

  const task = sendResetLink(env, request, email, now).catch((error) =>
    console.error("forgot-background-error", error instanceof Error ? error.message : String(error)),
  );
  if (typeof waitUntil === "function") waitUntil(task);
  else await task;
  return ok({ message: MESSAGE });
}

async function sendResetLink(env, request, email, now) {
  const user = await env.DB.prepare("SELECT id, email, name, status FROM admin_users WHERE email = ? AND role = 'super_admin' AND status = 'active'").bind(email).first();
  if (!user || user.status !== "active") return;

  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > ?")
    .bind(user.id, now - PER_USER_COOLDOWN_MS)
    .first("n");
  if (recent > 0) return;

  const token = randomToken(32);
  await env.DB.batch([
    // Only the newest link stays valid.
    env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now, user.id),
    env.DB.prepare("INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(
      user.id,
      await sha256Hex(token),
      now,
      now + RESET_TTL_MS,
    ),
  ]);

  const base = String(env.ADMIN_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
  const link = `${base}/admin/#/reset?token=${encodeURIComponent(token)}`;
  await sendMail(env, request, {
    to: user.email,
    subject: "靜初苑後台：重設密碼",
    text: `您好，\n\n請在 30 分鐘內點以下連結重設後台密碼（只能使用一次）：\n${link}\n\n如果不是您本人申請，請忽略這封信。`,
    html: `<p>您好，</p><p>請在 30 分鐘內點以下連結重設後台密碼（只能使用一次）：</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>如果不是您本人申請，請忽略這封信。</p>`,
  });
}
