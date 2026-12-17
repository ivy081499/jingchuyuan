// M02 admin account management helpers (super admin only; enforced by the endpoints).
import { escapeHtml, sendMail } from "./mail.js";
import { hashPassword, randomToken, sha256Hex } from "./password.js";

export const NAME_MAX = 40;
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

export const getUserRow = (env, id) => env.DB.prepare(`SELECT ${USER_COLUMNS} FROM admin_users WHERE id = ? AND instr(email, '@') > 0`).bind(id).first();

export function parseUserId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}


/** Hash for an account that has no usable password yet (invited, not set). */
export const unusablePassword = () => hashPassword(randomToken(32));

/**
 * Issues a single-use set-password link (same password_resets mechanism as 忘記密碼) and e-mails it.
 */
export async function sendPasswordLink(env, request, user) {
  const now = Date.now();
  const ttl = RESET_TTL_MS;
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
  const lines =
    ["管理員為您的後台帳號寄出了重設密碼連結。", "請在 30 分鐘內點以下連結重設密碼（只能使用一次）："];
  const footer = "如果您沒有需要重設，請忽略這封信。";
  return sendMail(env, request, {
    to: user.email,
    subject: "靜初苑後台：重設密碼",
    text: [greeting, "", ...lines, link, "", footer].join("\n"),
    html: `<p>${escapeHtml(greeting)}</p>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>${escapeHtml(footer)}</p>`,
  });
}
