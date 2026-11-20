// GET  /api/admin/users — every admin account (spec M02, super admin).
// POST /api/admin/users — create one. Body: { name, email, role, mode: "password" | "invite" }.
//   "password": a temporary password is returned ONCE in the response; the user must change it at first login.
//   "invite":   no usable password; a 24h single-use set-password link is e-mailed (password_resets mechanism).
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, normalizeEmail, ok, readJsonBody } from "../../../../server/lib/http.js";
import { hashPassword } from "../../../../server/lib/password.js";
import {
  getUserRow,
  isValidEmail,
  NAME_MAX,
  sendPasswordLink,
  temporaryPassword,
  toUserItem,
  unusablePassword,
  USER_COLUMNS,
} from "../../../../server/lib/users.js";
import { isRole, ROLES } from "../../../../src/lib/admin/permissions.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "users.manage");
  if (denied) return denied;
  const { results } = await context.env.DB.prepare(
    `SELECT ${USER_COLUMNS} FROM admin_users ORDER BY status = 'active' DESC, role = 'super_admin' DESC, created_at, id`,
  ).all();
  return ok({ users: (results || []).map(toUserItem), selfId: getAuth(context).user.id });
}

export async function onRequestPost(context) {
  const denied = requirePermission(context, "users.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user: actor } = getAuth(context);

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normalizeEmail(body.email);
  const { role, mode } = body;
  if (!name) return fail(400, "name-required", "請填寫姓名");
  if (name.length > NAME_MAX) return fail(400, "name-too-long", `姓名最多 ${NAME_MAX} 字`);
  if (!email || !isValidEmail(email)) return fail(400, "invalid-email", "請填寫有效的 Email");
  if (!isRole(role)) return fail(400, "invalid-role", "請選擇角色");
  if (mode !== "password" && mode !== "invite") return fail(400, "invalid-mode", "請選擇建立方式");

  const exists = await env.DB.prepare("SELECT id FROM admin_users WHERE email = ?").bind(email).first();
  if (exists) return fail(409, "email-exists", "這個 Email 已經有帳號了");

  const password = mode === "password" ? temporaryPassword() : null;
  const { hash, salt } = password ? await hashPassword(password) : await unusablePassword();
  let id;
  try {
    const result = await env.DB.prepare(
      `INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 'active', 0, ?)`,
    )
      .bind(email, name, role, hash, salt, Date.now())
      .run();
    id = result.meta?.last_row_id;
  } catch (error) {
    if (String(error?.message || error).includes("UNIQUE")) return fail(409, "email-exists", "這個 Email 已經有帳號了");
    throw error;
  }
  const row = await getUserRow(env, id);

  let mailSent = null;
  if (mode === "invite") mailSent = (await sendPasswordLink(env, request, row, { invite: true })).ok;
  await audit(env, request, {
    actorId: actor.id,
    action: mode === "invite" ? "user_invited" : "user_created",
    target: email,
    summary: `新增${ROLES[role]}「${name}」，${mode === "invite" ? `寄送邀請信${mailSent ? "" : "（寄送失敗）"}` : "產生臨時密碼"}`,
  });

  if (mode === "password") {
    return ok({
      user: toUserItem(row),
      temporaryPassword: password,
      message: "帳號已建立。臨時密碼只會顯示這一次，請複製後交給對方，對方第一次登入時必須改密碼。",
    });
  }
  return ok({
    user: toUserItem(row),
    mailSent,
    message: mailSent ? "帳號已建立，邀請信已寄出（連結 24 小時內有效）" : "帳號已建立，但邀請信寄送失敗，請稍後按「寄重設信」重新寄送",
  });
}
