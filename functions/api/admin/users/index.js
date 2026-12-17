// GET  /api/admin/users — every admin account (spec M02, super admin).
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, normalizeEmail, ok, readJsonBody } from "../../../../server/lib/http.js";
import {
  getUserRow,
  isValidEmail,
  NAME_MAX,
  toUserItem,
  unusablePassword,
  USER_COLUMNS,
} from "../../../../server/lib/users.js";
import { isRole, ROLES } from "../../../../src/lib/admin/permissions.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "users.manage");
  if (denied) return denied;
  const { results } = await context.env.DB.prepare(
    `SELECT ${USER_COLUMNS} FROM admin_users WHERE instr(email, '@') > 0 ORDER BY status = 'active' DESC, role = 'super_admin' DESC, created_at, id`,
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
  const { role } = body;
  if (!name) return fail(400, "name-required", "請填寫姓名");
  if (name.length > NAME_MAX) return fail(400, "name-too-long", `姓名最多 ${NAME_MAX} 字`);
  if (!email || !isValidEmail(email)) return fail(400, "invalid-email", "請填寫有效的 Email");
  if (!isRole(role)) return fail(400, "invalid-role", "請選擇角色");

  const exists = await env.DB.prepare("SELECT id FROM admin_users WHERE email = ?").bind(email).first();
  if (exists) return fail(409, "email-exists", "這個 Email 已經有帳號了");

  const { hash, salt } = await unusablePassword();
  let id;
  try {
    const result = await env.DB.prepare(
      `INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 'active', 0, ?)`,
    )
      .bind(email, name, role, hash, salt, Date.now())
      .run();
    id = result.meta?.last_row_id;
  } catch (error) {
    if (String(error?.message || error).includes("UNIQUE")) return fail(409, "email-exists", "這個 Email 已經有帳號了");
    throw error;
  }
  const row = await getUserRow(env, id);

  await audit(env, request, {
    actorId: actor.id, action: "user_created", target: email, summary: `新增 Google 帳號「${name}」（${ROLES[role]}）`,
  });
  return ok({ user: toUserItem(row), message: "帳號已建立，可使用 Google 登入" });
}
