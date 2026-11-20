// POST /api/admin/users/:id/reset — e-mail a single-use password link to that account (spec M02, super admin).
// Accounts that never signed in get the 24h invitation again; others get the 30-minute reset link.
import { audit } from "../../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../../server/lib/guard.js";
import { fail, ok } from "../../../../../server/lib/http.js";
import { getUserRow, parseUserId, sendPasswordLink } from "../../../../../server/lib/users.js";

export async function onRequestPost(context) {
  const denied = requirePermission(context, "users.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user: actor } = getAuth(context);
  const id = parseUserId(context.params.id);
  const row = id ? await getUserRow(env, id) : null;
  if (!row) return fail(404, "not-found", "找不到這個帳號");
  if (row.status !== "active") return fail(400, "user-disabled", "帳號已停用，請先啟用再寄送");

  const invite = row.last_login_at == null;
  const result = await sendPasswordLink(env, request, row, { invite });
  await audit(env, request, {
    actorId: actor.id,
    action: "user_reset_sent",
    target: row.email,
    summary: `${invite ? "重新寄送邀請信" : "寄送重設密碼信"}${result.ok ? "" : "（寄送失敗）"}`,
  });
  if (!result.ok) return fail(502, "mail-failed", "信件寄送失敗，請稍後再試");
  return ok({ message: invite ? "已重新寄出邀請信（24 小時內有效）" : "已寄出重設密碼信（30 分鐘內有效）" });
}
