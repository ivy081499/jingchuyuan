// GET /api/admin/audit — operation log (spec M17, super admin, read-only).
// Query: page (1-based), actor (admin user id, or "system" for automatic jobs), action, from / to (YYYY-MM-DD,
// Taiwan time, both inclusive). 50 rows per page, newest first.
import { requirePermission } from "../../../server/lib/guard.js";
import { fail, ok } from "../../../server/lib/http.js";
import { AUDIT_ACTIONS, auditActionLabel } from "../../../src/lib/admin/audit-actions.js";

const PAGE_SIZE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Start of a Taiwan calendar day in ms, or NaN.
const taipeiDayStart = (value) => (DATE_PATTERN.test(value) ? Date.parse(`${value}T00:00:00+08:00`) : NaN);

export async function onRequestGet(context) {
  const denied = requirePermission(context, "audit.view");
  if (denied) return denied;
  const { env, request } = context;
  const params = new URL(request.url).searchParams;

  const where = [];
  const binds = [];
  const actor = params.get("actor") || "";
  if (actor === "system") where.push("a.actor_id IS NULL");
  else if (actor) {
    const id = Number(actor);
    if (!Number.isSafeInteger(id) || id <= 0) return fail(400, "bad-request", "操作者條件有誤");
    where.push("a.actor_id = ?");
    binds.push(id);
  }
  const action = params.get("action") || "";
  if (action) {
    if (action.length > 64) return fail(400, "bad-request", "動作條件有誤");
    where.push("a.action = ?");
    binds.push(action);
  }
  for (const [name, op, offset] of [
    ["from", ">=", 0],
    ["to", "<", DAY_MS],
  ]) {
    const value = params.get(name) || "";
    if (!value) continue;
    const start = taipeiDayStart(value);
    if (!Number.isFinite(start)) return fail(400, "bad-request", "日期格式有誤");
    where.push(`a.at ${op} ?`);
    binds.push(start + offset);
  }

  const page = Math.max(1, Math.min(100000, Number.parseInt(params.get("page") || "1", 10) || 1));
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const { n: total } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log a ${clause}`).bind(...binds).first();
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.at, a.actor_id, a.action, a.target, a.summary, a.ip, u.name AS actor_name, u.email AS actor_email
       FROM audit_log a LEFT JOIN admin_users u ON u.id = a.actor_id
       ${clause} ORDER BY a.at DESC, a.id DESC LIMIT ? OFFSET ?`,
  )
    .bind(...binds, PAGE_SIZE, (page - 1) * PAGE_SIZE)
    .all();

  // Filter options: every admin account (also disabled ones, whose old entries stay) and every known action.
  const { results: users } = await env.DB.prepare("SELECT id, name, email, status FROM admin_users ORDER BY name, email").all();

  return ok({
    entries: results.map((row) => ({
      id: row.id,
      at: row.at,
      actor: row.actor_id == null ? null : { id: row.actor_id, name: row.actor_name || row.actor_email || `帳號 ${row.actor_id}` },
      action: row.action,
      actionLabel: auditActionLabel(row.action),
      target: row.target,
      summary: row.summary,
      ip: row.ip,
    })),
    page,
    pageSize: PAGE_SIZE,
    total,
    actors: users.map((u) => ({ id: u.id, name: u.name || u.email, email: u.email, disabled: u.status !== "active" })),
    actions: Object.entries(AUDIT_ACTIONS).map(([value, label]) => ({ value, label })),
  });
}
