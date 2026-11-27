// POST /api/admin/form-settings/test-email — sends a test notification to the SAVED recipients (spec M14; super admin).
// Uses the shared mail module: without RESEND_API_KEY (local dev) the message is only logged.
import { audit } from "../../../../server/lib/audit.js";
import { getFormSettings } from "../../../../server/lib/form-settings.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, ok } from "../../../../server/lib/http.js";
import { sendMail } from "../../../../server/lib/mail.js";

export async function onRequestPost(context) {
  const denied = requirePermission(context, "form_settings.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const settings = await getFormSettings(env);
  if (!settings.recipients.length) return fail(400, "no-recipients", "請先儲存通知收件信箱，再寄測試信");

  const text = ["這是靜初苑網站後台寄出的測試信。", "收到這封信，代表聯絡表單的通知會寄到這個信箱。", "", `寄送人：${user.name || user.email}`].join("\n");
  const result = await sendMail(env, request, { to: settings.recipients, subject: `【測試】${settings.subject}`, text });
  await audit(env, request, {
    actorId: user.id,
    action: "form_settings_test_email",
    target: "form_settings",
    summary: `寄送表單通知測試信（${settings.recipients.length} 個收件信箱）${result.ok ? "" : "，寄送失敗"}`,
  });
  if (!result.ok) return fail(502, "mail-failed", "測試信寄送失敗，請確認信箱設定後再試");
  return ok({
    logged: Boolean(result.logged),
    message: result.logged ? "本機環境不會真的寄信，測試信內容已記錄在伺服器紀錄中" : `測試信已寄出到 ${settings.recipients.join("、")}`,
  });
}
