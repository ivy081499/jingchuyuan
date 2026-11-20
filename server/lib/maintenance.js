// Daily maintenance (spec M12 purge, M15 / M17 retention, M18). Pages Functions have no cron, so the admin
// middleware calls runDailyMaintenanceIfDue() through ctx.waitUntil on signed-in admin requests; a
// "maintenance_last_run" row in system_settings, claimed with one conditional upsert, makes sure it runs
// at most once per 24 hours even when several requests arrive together.
import { audit } from "./audit.js";
import { purgeTrashedMedia } from "./media.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAINTENANCE_INTERVAL_MS = DAY_MS;
export const LOGIN_ATTEMPTS_RETENTION_DAYS = 30;
const LAST_RUN_KEY = "maintenance_last_run";
const LAST_RESULT_KEY = "maintenance_last_result";

// Retention settings editable in M18 (ranges from the spec / task).
export const RETENTION_SETTINGS = {
  inquiryMonths: { key: "retention_inquiry_months", default: 12, min: 1, max: 60, label: "詢問紀錄（結案後幾個月）" },
  auditDays: { key: "retention_audit_days", default: 365, min: 30, max: 1095, label: "操作紀錄（幾天）" },
};

export async function getSetting(env, key) {
  const row = await env.DB.prepare("SELECT value FROM system_settings WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

export const setSetting = (env, key, value) =>
  env.DB.prepare("INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, String(value))
    .run();

/** @returns {Promise<{ inquiryMonths: number, auditDays: number }>} stored values, or defaults when missing / out of range */
export async function getRetention(env) {
  const out = {};
  for (const [name, def] of Object.entries(RETENTION_SETTINGS)) {
    const value = Number(await getSetting(env, def.key));
    out[name] = Number.isInteger(value) && value >= def.min && value <= def.max ? value : def.default;
  }
  return out;
}

/** Cut-off for "closed more than N months ago": same day-of-month N calendar months back (UTC). */
export function monthsAgo(now, months) {
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.getTime();
}

/**
 * Runs every maintenance task once and writes one audit entry with the counts.
 * @returns {Promise<{ ranAt: number, counts: object }>}
 */
export async function runMaintenance(env, { now = Date.now(), request = null, actorId = null, manual = false } = {}) {
  const retention = await getRetention(env);
  const media = await purgeTrashedMedia(env, { now, request });

  const inquiryCutoff = monthsAgo(now, retention.inquiryMonths);
  const closedOld = "SELECT id FROM inquiries WHERE status IN ('closed', 'no_follow_up') AND closed_at IS NOT NULL AND closed_at < ?";
  const [audits, attempts, sessions, resets, , , inquiries] = await env.DB.batch([
    env.DB.prepare("DELETE FROM audit_log WHERE at < ?").bind(now - retention.auditDays * DAY_MS),
    env.DB.prepare("DELETE FROM login_attempts WHERE at < ?").bind(now - LOGIN_ATTEMPTS_RETENTION_DAYS * DAY_MS),
    env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM password_resets WHERE used_at IS NOT NULL OR expires_at <= ?").bind(now),
    // Notes / history first, so the deletion does not depend on foreign-key cascade being enabled.
    env.DB.prepare(`DELETE FROM inquiry_notes WHERE inquiry_id IN (${closedOld})`).bind(inquiryCutoff),
    env.DB.prepare(`DELETE FROM inquiry_events WHERE inquiry_id IN (${closedOld})`).bind(inquiryCutoff),
    env.DB.prepare("DELETE FROM inquiries WHERE status IN ('closed', 'no_follow_up') AND closed_at IS NOT NULL AND closed_at < ?").bind(inquiryCutoff),
  ]);
  const changes = (res) => res.meta?.changes ?? 0;
  const counts = {
    media: media.purged.length,
    mediaSkipped: media.skipped.length,
    auditLog: changes(audits),
    loginAttempts: changes(attempts),
    sessions: changes(sessions),
    passwordResets: changes(resets),
    inquiries: changes(inquiries),
  };

  const summary =
    `${manual ? "手動" : "每日自動"}系統維護：永久刪除回收區圖片 ${counts.media} 張` +
    (counts.mediaSkipped ? `（${counts.mediaSkipped} 張仍被引用，暫不刪除）` : "") +
    `、操作紀錄 ${counts.auditLog} 筆、登入紀錄 ${counts.loginAttempts} 筆、過期登入狀態 ${counts.sessions} 筆、` +
    `重設密碼連結 ${counts.passwordResets} 筆、已結案詢問 ${counts.inquiries} 筆`;
  await audit(env, request, { actorId, action: "maintenance_run", target: "system", summary });
  await setSetting(env, LAST_RESULT_KEY, JSON.stringify({ ranAt: now, manual, counts }));
  return { ranAt: now, counts };
}

/**
 * Claims today's run (atomic: only one concurrent caller gets `changes = 1`), then runs it.
 * Never throws: errors are logged so the admin request is not affected.
 * @returns {Promise<boolean>} whether this call ran the maintenance
 */
export async function runDailyMaintenanceIfDue(env, { now = Date.now() } = {}) {
  try {
    const last = Number(await getSetting(env, LAST_RUN_KEY));
    if (Number.isFinite(last) && last > now - MAINTENANCE_INTERVAL_MS) return false;

    const claim = await env.DB.prepare(
      `INSERT INTO system_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(system_settings.value AS INTEGER) <= ?`,
    )
      .bind(LAST_RUN_KEY, String(now), now - MAINTENANCE_INTERVAL_MS)
      .run();
    if (!claim.meta?.changes) return false;

    await runMaintenance(env, { now });
    return true;
  } catch (error) {
    console.error("daily-maintenance-failed", error instanceof Error ? error.stack || error.message : String(error));
    return false;
  }
}

/** Manual run (M18 button): always runs, and counts as today's run. */
export async function runMaintenanceNow(env, { request, actorId }) {
  const now = Date.now();
  await setSetting(env, LAST_RUN_KEY, now);
  return runMaintenance(env, { now, request, actorId, manual: true });
}

/** @returns {Promise<{ lastRunAt: number | null, lastResult: object | null }>} */
export async function getMaintenanceStatus(env) {
  const last = Number(await getSetting(env, LAST_RUN_KEY));
  let lastResult = null;
  try {
    lastResult = JSON.parse((await getSetting(env, LAST_RESULT_KEY)) || "null");
  } catch {}
  return { lastRunAt: Number.isFinite(last) && last > 0 ? last : null, lastResult };
}
