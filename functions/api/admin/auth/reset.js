// POST /api/admin/auth/reset  { token, password }
// Single-use, 30-minute token. Success logs the user out everywhere and clears any lock.
import { audit } from "../../../../server/lib/audit.js";
import { fail, ok, readJsonBody, str } from "../../../../server/lib/http.js";
import { checkPasswordPolicy, hashPassword, PASSWORD_MAX_LENGTH, sha256Hex } from "../../../../server/lib/password.js";
import { deleteUserSessions } from "../../../../server/lib/session.js";

const INVALID = () => fail(400, "invalid-token", "重設連結無效或已過期，請重新申請");

export async function onRequestPost({ request, env }) {
  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤");
  const token = str(body.token, 100);
  const password = str(body.password, PASSWORD_MAX_LENGTH + 1);
  if (!token) return INVALID();

  const policyError = checkPasswordPolicy(password);
  if (policyError) return fail(400, "weak-password", policyError);

  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT r.id, r.user_id, u.email, u.status, u.role FROM password_resets r JOIN admin_users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ?`,
  )
    .bind(await sha256Hex(token), now)
    .first();
  if (!row || row.role !== "super_admin" || row.status !== "active") return INVALID();

  // Claim the token atomically so it can only ever be used once.
  const claim = await env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, row.id).run();
  if (!claim.meta || claim.meta.changes !== 1) return INVALID();

  const { hash, salt } = await hashPassword(password);
  await env.DB.prepare(
    "UPDATE admin_users SET password_hash = ?, password_salt = ?, must_change_password = 0, failed_count = 0, locked_until = NULL WHERE id = ? AND role = 'super_admin' AND status = 'active'",
  )
    .bind(hash, salt, row.user_id)
    .run();
  await deleteUserSessions(env, row.user_id);
  await audit(env, request, { actorId: row.user_id, action: "password_reset", target: row.email });

  return ok({ message: "密碼已重設，請用新密碼登入" });
}
