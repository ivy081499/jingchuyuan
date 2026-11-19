// Audit log (spec M17). A failed audit write is logged but never breaks the request.
// `request` may be null for scheduled jobs (no IP recorded).
import { getClientIp } from "./http.js";

export async function audit(env, request, { actorId = null, action, target = null, summary = null }) {
  try {
    await env.DB.prepare("INSERT INTO audit_log (at, actor_id, action, target, summary, ip) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(Date.now(), actorId, action, target, summary, request ? getClientIp(request) : null)
      .run();
  } catch (error) {
    console.error("audit-log-write-failed", action, error instanceof Error ? error.message : String(error));
  }
}
