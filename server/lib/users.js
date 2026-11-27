// M02 admin account management helpers (super admin only; enforced by the endpoints).
import { escapeHtml, sendMail } from "./mail.js";
import { hashPassword, randomToken, sha256Hex } from "./password.js";

export const NAME_MAX = 40;
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 30 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isValidEmail = (email) => email.length <= 254 && EMAIL_PATTERN.test(email);

export function toUserItem(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    mustChangePassword: Boolean(row.must_change_password),
    locked: Boolean(row.locked_until && row.locked_until > Date.now()),
    lastLoginAt: row.last_login_at ?? null,
    createdAt: row.created_at,
  };
}

export const USER_COLUMNS = "id, email, name, role, status, must_change_password, locked_until, last_login_at, created_at";

export const getUserRow = (env, id) => env.DB.prepare(`SELECT ${USER_COLUMNS} FROM admin_users WHERE id = ?`).bind(id).first();

export function parseUserId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Temporary password shown once to the creating super admin (base64url, 16 chars). */
export const temporaryPassword = () => randomToken(12);

/** Hash for an account that has no usable password yet (invited, not set). */
export const unusablePassword = () => hashPassword(randomToken(32));

/**
 * Issues a single-use set-password link (same password_resets mechanism as 忘記密碼) and e-mails it.
 * Older unused links of that user stop working. `invite` = 24h invitation wording, otherwise a 30-minute reset.
 */
export async function sendPasswordLink(env, request, user, { invite }) {
  const now = Date.now();
  const ttl = invite ? INVITE_TTL_MS : RESET_TTL_MS;
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now, user.id),
    env.DB.prepare("INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(
      user.id,
      await sha256Hex(token),
      now,
      now + ttl,
    ),
  ]);

  const base = String(env.ADMIN_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
  const link = `${base}/admin/#/reset?token=${encodeURIComponent(token)}`;
  const greeting = `${user.name || "您"}好，`;
  const lines = invite
    ? ["靜初苑網站後台已為您建立帳號（登入 Email：" + user.email + "）。", "請在 24 小時內點以下連結設定密碼（只能使用一次）："]
    : ["管理員為您的後台帳號寄出了重設密碼連結。", "請在 30 分鐘內點以下連結重設密碼（只能使用一次）："];
  const footer = invite ? "連結過期請聯絡網站管理員重新寄送。" : "如果您沒有需要重設，請忽略這封信。";
  return sendMail(env, request, {
    to: user.email,
    subject: invite ? "靜初苑後台：帳號邀請" : "靜初苑後台：重設密碼",
    text: [greeting, "", ...lines, link, "", footer].join("\n"),
    html: `<p>${escapeHtml(greeting)}</p>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>${escapeHtml(footer)}</p>`,
  });
}
