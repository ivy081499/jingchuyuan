// GET /api/admin/system — system information for 系統維護 (spec M18 A, C, D; super admin):
// live version, row counts, media usage, retention settings, last maintenance run.
import { deployApiConfigured } from "../../../../server/lib/deploy-status.js";
import { requirePermission } from "../../../../server/lib/guard.js";
import { ok } from "../../../../server/lib/http.js";
import { getMaintenanceStatus, getRetention, RETENTION_SETTINGS } from "../../../../server/lib/maintenance.js";
import { latestVersionRow, toVersionInfo } from "../../../../server/lib/publish.js";

// Fixed list (never user input) → safe to put in the SQL text.
const TABLES = [
  ["admin_users", "管理員帳號"],
  ["admin_sessions", "登入中的裝置"],
  ["content_drafts", "草稿模組"],
  ["content_versions", "已發布版本"],
  ["media", "圖片（含回收區）"],
  ["inquiries", "詢問紀錄"],
  ["inquiry_notes", "詢問備註"],
  ["audit_log", "操作紀錄"],
  ["login_attempts", "登入嘗試紀錄"],
];

export async function onRequestGet(context) {
  const denied = requirePermission(context, "system.manage");
  if (denied) return denied;
  const { env } = context;

  const counts = await env.DB.prepare(`SELECT ${TABLES.map(([table], i) => `(SELECT COUNT(*) FROM ${table}) AS c${i}`).join(", ")}`).first();
  const media = await env.DB.prepare(
    `SELECT COALESCE(SUM(trashed_at IS NULL), 0) AS active, COALESCE(SUM(CASE WHEN trashed_at IS NULL THEN bytes END), 0) AS active_bytes,
            COALESCE(SUM(trashed_at IS NOT NULL), 0) AS trashed, COALESCE(SUM(CASE WHEN trashed_at IS NOT NULL THEN bytes END), 0) AS trashed_bytes
       FROM media`,
  ).first();

  return ok({
    live: toVersionInfo(await latestVersionRow(env)),
    deployConfigured: deployApiConfigured(env),
    tables: TABLES.map(([key, label], i) => ({ key, label, count: counts[`c${i}`] })),
    media: { count: media.active, bytes: media.active_bytes, trashedCount: media.trashed, trashedBytes: media.trashed_bytes },
    retention: await getRetention(env),
    retentionLimits: Object.fromEntries(Object.entries(RETENTION_SETTINGS).map(([name, def]) => [name, { min: def.min, max: def.max, default: def.default }])),
    maintenance: await getMaintenanceStatus(env),
  });
}
