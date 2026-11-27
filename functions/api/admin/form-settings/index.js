// GET / PUT /api/admin/form-settings — notification recipients, subject and visitor messages (spec M14; super admin).
// These take effect immediately. Field text / limits / options are the `contact_form` draft (take effect on 發布).
import { audit } from "../../../../server/lib/audit.js";
import { DEFAULT_FORM_SETTINGS, getFormSettings, saveFormSettings, SETTINGS_LIMITS, validateFormSettings } from "../../../../server/lib/form-settings.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, json, ok, readJsonBody } from "../../../../server/lib/http.js";

const toView = (settings) => ({
  recipients: settings.recipients,
  subject: settings.subject,
  successMessage: settings.successMessage,
  failureMessage: settings.failureMessage,
  stored: settings.stored,
  updatedAt: settings.updatedAt,
});

export async function onRequestGet(context) {
  const denied = requirePermission(context, "form_settings.manage");
  if (denied) return denied;
  const { env } = context;
  const settings = await getFormSettings(env);
  return ok({
    settings: toView(settings),
    defaults: { ...DEFAULT_FORM_SETTINGS },
    limits: SETTINGS_LIMITS,
    // Whether CONTACT_TO_EMAIL is set (used while no recipients are saved). The value itself is not shown.
    envRecipientConfigured: Boolean(env.CONTACT_TO_EMAIL),
  });
}

export async function onRequestPut(context) {
  const denied = requirePermission(context, "form_settings.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  const result = validateFormSettings(body);
  if (result.issues) return json({ ok: false, code: "invalid-settings", message: result.issues[0].message, issues: result.issues }, 400);

  const before = await getFormSettings(env);
  await saveFormSettings(env, result.data, user.id);
  const after = await getFormSettings(env);

  const changed = [];
  if (before.recipients.join(",") !== after.recipients.join(",")) changed.push(`通知收件信箱（${before.recipients.join("、") || "未設定"} → ${after.recipients.join("、")}）`);
  if (before.subject !== after.subject) changed.push("通知信主旨");
  if (before.successMessage !== after.successMessage) changed.push("送出成功訊息");
  if (before.failureMessage !== after.failureMessage) changed.push("送出失敗訊息");
  const saved = changed.length > 0 || !before.stored;
  if (saved) {
    await audit(env, request, {
      actorId: user.id,
      action: "form_settings_updated",
      target: "form_settings",
      summary: `修改表單設定：${changed.length ? changed.join("、") : "首次儲存"}`,
    });
  }
  return ok({ settings: toView(after), message: saved ? "已儲存，立即生效" : "設定沒有變更" });
}
