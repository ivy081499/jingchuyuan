// PUT /api/admin/system/settings — retention settings (spec M18 C; super admin).
// Body: { inquiryMonths: 1–60, auditDays: 30–1095 } (whole numbers, both required).
import { audit } from "../../../../server/lib/audit.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { fail, ok, readJsonBody } from "../../../../server/lib/http.js";
import { getRetention, RETENTION_SETTINGS, setSetting } from "../../../../server/lib/maintenance.js";

export async function onRequestPut(context) {
  const denied = requirePermission(context, "system.manage");
  if (denied) return denied;
  const { env, request } = context;
  const { user } = getAuth(context);

  const body = await readJsonBody(request);
  if (!body) return fail(400, "bad-request", "資料格式錯誤，請重新整理頁面後再試");
  for (const [name, def] of Object.entries(RETENTION_SETTINGS)) {
    const value = body[name];
    if (!Number.isInteger(value) || value < def.min || value > def.max) {
      return fail(400, "invalid-setting", `${def.label}請填 ${def.min}～${def.max} 的整數`);
    }
  }

  const before = await getRetention(env);
  for (const [name, def] of Object.entries(RETENTION_SETTINGS)) await setSetting(env, def.key, body[name]);
  const after = await getRetention(env);

  const parts = [];
  if (before.inquiryMonths !== after.inquiryMonths) parts.push(`詢問紀錄 ${before.inquiryMonths} → ${after.inquiryMonths} 個月`);
  if (before.auditDays !== after.auditDays) parts.push(`操作紀錄 ${before.auditDays} → ${after.auditDays} 天`);
  if (parts.length) {
    await audit(env, request, { actorId: user.id, action: "system_settings_updated", target: "retention", summary: `修改保存期限：${parts.join("、")}` });
  }
  return ok({ retention: after, message: parts.length ? "已儲存保存期限" : "保存期限沒有變更" });
}
