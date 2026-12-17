// POST /api/admin/auth/change-password  { currentPassword, newPassword }
// Requires login (middleware). Other sessions of the same user are revoked.
import { audit } from "../../../../server/lib/audit.js";
import { getAuth } from "../../../../server/lib/guard.js";
import { fail, ok, readJsonBody, str } from "../../../../server/lib/http.js";
import { checkPasswordPolicy, hashPassword, PASSWORD_MAX_LENGTH, verifyPassword } from "../../../../server/lib/password.js";
import { deleteUserSessions } from "../../../../server/lib/session.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = getAuth(context);
  if (auth && auth.user.role !== "super_admin") return fail(403, "forbidden", "沒有權限");
  if (!auth) return fail(401, "unauthorized", "請先登入");

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤");
  const currentPassword = str(body.currentPassword, PASSWORD_MAX_LENGTH);
  const newPassword = str(body.newPassword, PASSWORD_MAX_LENGTH + 1);

  const policyError = checkPasswordPolicy(newPassword);
  if (policyError) return fail(400, "weak-password", policyError);
  if (currentPassword === newPassword) return fail(400, "same-password", "新密碼不能與目前密碼相同");

  const user = await env.DB.prepare("SELECT id, email, password_hash, password_salt FROM admin_users WHERE id = ? AND role = 'super_admin' AND status = 'active'").bind(auth.user.id).first();
  if (!user || !currentPassword || !(await verifyPassword(currentPassword, user.password_hash, user.password_salt))) {
    await audit(env, request, { actorId: auth.user.id, action: "password_change_failed", target: auth.user.email, summary: "目前密碼錯誤" });
    return fail(400, "wrong-password", "目前密碼不正確");
  }

  const { hash, salt } = await hashPassword(newPassword);
  await env.DB.prepare("UPDATE admin_users SET password_hash = ?, password_salt = ?, must_change_password = 0 WHERE id = ? AND role = 'super_admin' AND status = 'active'")
    .bind(hash, salt, user.id)
    .run();
  await deleteUserSessions(env, user.id, auth.session.id);
  await audit(env, request, { actorId: user.id, action: "password_changed", target: user.email });

  return ok({ message: "密碼已更新，其他裝置的登入已全部登出" });
}
