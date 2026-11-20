// PATCH /api/admin/users/:id — change name / role / status (spec M02, super admin).
// Body: { name?, role?, status?: "active" | "disabled" }.
// Rules: nobody can disable or change the role of their own account; at least one active super admin must
// remain. The last-super-admin rule is part of the UPDATE's WHERE clause, so two concurrent requests cannot
// both pass it. Disabling also signs the user out everywhere and voids unused password links (same batch).
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, ok, readJsonBody } from "../../../../server/lib/http.js";
import { getUserRow, NAME_MAX, parseUserId, toUserItem } from "../../../../server/lib/users.js";
import { isRole, ROLES } from "../../../../src/lib/admin/permissions.js";

const STATUS_LABELS = { active: "啟用", disabled: "停用" };

export async function onRequestPatch(context) {
  const denied = requirePermission(context, "users.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user: actor } = getAuth(context);
  const id = parseUserId(context.params.id);
  const row = id ? await getUserRow(env, id) : null;
  if (!row) return fail(404, "not-found", "找不到這個帳號");

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  let { name, role, status } = row;
  if ("name" in body) {
    name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return fail(400, "name-required", "請填寫姓名");
    if (name.length > NAME_MAX) return fail(400, "name-too-long", `姓名最多 ${NAME_MAX} 字`);
  }
  if ("role" in body) {
    if (!isRole(body.role)) return fail(400, "invalid-role", "請選擇角色");
    role = body.role;
  }
  if ("status" in body) {
    if (!Object.hasOwn(STATUS_LABELS, body.status)) return fail(400, "invalid-status", "狀態不正確");
    status = body.status;
  }

  if (row.id === actor.id && status !== row.status) return fail(400, "self-disable", "不能停用自己的帳號");
  if (row.id === actor.id && role !== row.role) return fail(400, "self-role", "不能變更自己的角色");

  const changes = [
    name !== row.name && `姓名「${row.name}」→「${name}」`,
    role !== row.role && `角色 ${ROLES[row.role]} → ${ROLES[role]}`,
    status !== row.status && `狀態 ${STATUS_LABELS[row.status]} → ${STATUS_LABELS[status]}`,
  ].filter(Boolean);
  if (!changes.length) return ok({ user: toUserItem(row), message: "沒有需要儲存的修改" });

  const now = Date.now();
  const disabledNow = "EXISTS (SELECT 1 FROM admin_users WHERE id = ?1 AND status = 'disabled')";
  const [update] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE admin_users SET name = ?2, role = ?3, status = ?4
        WHERE id = ?1
          AND ((?3 = 'super_admin' AND ?4 = 'active')
               OR NOT (role = 'super_admin' AND status = 'active')
               OR EXISTS (SELECT 1 FROM admin_users o WHERE o.id <> ?1 AND o.role = 'super_admin' AND o.status = 'active'))`,
    ).bind(id, name, role, status),
    env.DB.prepare(`DELETE FROM admin_sessions WHERE user_id = ?1 AND ${disabledNow}`).bind(id),
    env.DB.prepare(`UPDATE password_resets SET used_at = ?2 WHERE user_id = ?1 AND used_at IS NULL AND ${disabledNow}`).bind(id, now),
  ]);
  if (!update.meta || update.meta.changes !== 1) {
    return fail(400, "last-super-admin", "系統至少要保留 1 位啟用中的超級管理員，請先指定另一位超級管理員");
  }

  const action = status === row.status ? "user_updated" : status === "disabled" ? "user_disabled" : "user_enabled";
  await audit(env, request, { actorId: actor.id, action, target: row.email, summary: changes.join("；") });
  const message = action === "user_disabled" ? "帳號已停用，對方已被登出" : action === "user_enabled" ? "帳號已啟用" : "已儲存";
  return ok({ user: toUserItem(await getUserRow(env, id)), message });
}
