// Publishing (spec M16): all drafts → one validated whole-site version → Pages Deploy Hook.
// Deploy status values stored in content_versions.deploy_status:
//   in-progress   hook called, build not known to be finished (Pages API configured; blocks publishing up to 15 minutes)
//   triggered     hook called, but the Pages API is not configured so the result cannot be known (does not block)
//   success / failure   reported by the Cloudflare Pages API (see deploy-status.js)
//   skipped-local DEPLOY_HOOK_URL not set (local development): nothing was called
//   hook-failed   the Deploy Hook request itself failed
//   unknown       in-progress for more than 15 minutes and the Pages API (if configured) had no result;
//                 the latest version is asked again for a day (refreshLatestDeploy)
import { canonicalJson, getPublishedContent, loadDrafts, normalizeContent } from "./content.js";
import { deployApiConfigured, fetchDeployStatus } from "./deploy-status.js";
import { CONTENT_MODULES } from "../../src/lib/content/modules.js";
import { siteContentSchema } from "../../src/lib/content/schema.js";

export const VERSIONS_KEPT = 50;
export const DEPLOY_STALE_MS = 15 * 60 * 1000;
export const SUMMARY_MAX = 200;
// Deploys that certainly did not put the version online; anyone who may publish can retry them (redeploy).
export const DEPLOY_FAILED_STATUSES = ["hook-failed", "failure"];

export const moduleLabelFor = (top) => CONTENT_MODULES.find((mod) => mod.contentKeys.includes(top))?.label || "";

/** Whole-site content object from the draft modules (not yet validated). */
export function assembleDrafts(drafts) {
  const content = { schemaVersion: 1 };
  for (const mod of CONTENT_MODULES) Object.assign(content, drafts.get(mod.key)?.data);
  return content;
}

/**
 * Validates all drafts together as one site.
 * @returns {{ ok: true, content: object } | { ok: false, issues: { module: string, path: string, message: string }[] }}
 */
export function validateSite(drafts) {
  const result = siteContentSchema.safeParse(assembleDrafts(drafts));
  if (result.success) return { ok: true, content: result.data };
  return {
    ok: false,
    issues: result.error.issues.slice(0, 50).map((issue) => ({
      module: moduleLabelFor(issue.path[0]),
      path: issue.path.join("."),
      message: issue.message,
    })),
  };
}

/** Drafts and the published content they are compared against (normalized), in one place. */
export async function loadPublishState(env) {
  const drafts = await loadDrafts(env);
  const published = await getPublishedContent(env);
  return { drafts, published: normalizeContent(published.content), version: published.version };
}

/** Keys of draft modules that differ from the published content. */
export function changedModules(drafts, published) {
  return CONTENT_MODULES.filter((mod) => {
    const data = drafts.get(mod.key)?.data ?? {};
    return mod.contentKeys.some((key) => canonicalJson(data[key]) !== canonicalJson(published[key]));
  }).map((mod) => mod.key);
}

export const latestVersionRow = (env) =>
  env.DB.prepare(
    `SELECT v.id, v.summary, v.published_at, v.published_by, v.deploy_status, v.deploy_id, v.deploy_started_at, u.name AS publisher_name, u.email AS publisher_email
       FROM content_versions v LEFT JOIN admin_users u ON u.id = v.published_by
      ORDER BY v.id DESC LIMIT 1`,
  ).first();

export function toVersionInfo(row) {
  if (!row) return null;
  return {
    id: row.id,
    summary: row.summary,
    publishedAt: row.published_at,
    publishedBy: row.published_by == null ? null : { id: row.published_by, name: row.publisher_name || row.publisher_email || "" },
    deployStatus: row.deploy_status,
  };
}

/** Asks the Pages API for a version's deploy result; stores success / failure. True when one was stored. */
async function resolveDeploy(env, row) {
  const status = await fetchDeployStatus(env, { deployId: row.deploy_id, startedAt: row.deploy_started_at ?? row.published_at });
  if (status !== "success" && status !== "failure") return false;
  await env.DB.prepare("UPDATE content_versions SET deploy_status = ? WHERE id = ? AND deploy_status IN ('in-progress', 'unknown')")
    .bind(status, row.id)
    .run();
  return true;
}

/**
 * True while a deploy started less than 15 minutes ago has no result. Older ones are marked "unknown",
 * after first asking the Pages API (when configured), so a deploy nobody watched still ends as success / failure.
 */
export async function deployInProgress(env, now = Date.now()) {
  if (deployApiConfigured(env)) {
    const { results } = await env.DB.prepare(
      "SELECT id, deploy_id, deploy_started_at, published_at FROM content_versions WHERE deploy_status = 'in-progress' AND COALESCE(deploy_started_at, published_at) <= ?",
    )
      .bind(now - DEPLOY_STALE_MS)
      .all();
    for (const row of results) await resolveDeploy(env, row);
  }
  await env.DB.prepare(
    "UPDATE content_versions SET deploy_status = 'unknown' WHERE deploy_status = 'in-progress' AND COALESCE(deploy_started_at, published_at) <= ?",
  )
    .bind(now - DEPLOY_STALE_MS)
    .run();
  const row = await env.DB.prepare("SELECT 1 AS busy FROM content_versions WHERE deploy_status = 'in-progress' LIMIT 1").first();
  return Boolean(row);
}

/**
 * Latest version with its deploy result refreshed from the Pages API (when configured) while it is in progress,
 * or "unknown" within a day of starting (the API may have been unreachable). Used by the publish page and dashboard.
 * @returns {Promise<{ busy: boolean, row: object | null }>}
 */
export async function refreshLatestDeploy(env, now = Date.now()) {
  const busy = await deployInProgress(env, now);
  let row = await latestVersionRow(env);
  const started = row ? (row.deploy_started_at ?? row.published_at) : 0;
  const recheck = row?.deploy_status === "in-progress" || (row?.deploy_status === "unknown" && started > now - 24 * 60 * 60 * 1000);
  if (recheck && deployApiConfigured(env) && (await resolveDeploy(env, row))) row = await latestVersionRow(env);
  return { busy: busy && row?.deploy_status === "in-progress", row };
}

/** Keeps the newest 50 versions. */
export const pruneVersions = (env) =>
  env.DB.prepare(`DELETE FROM content_versions WHERE id NOT IN (SELECT id FROM content_versions ORDER BY id DESC LIMIT ${VERSIONS_KEPT})`).run();

/**
 * Calls the Pages Deploy Hook (POST, no body). Never called when DEPLOY_HOOK_URL is unset.
 * @returns {Promise<{ status: "in-progress" | "skipped-local" | "hook-failed", deployId: string | null }>}
 */
export async function triggerDeploy(env) {
  const url = String(env.DEPLOY_HOOK_URL || "").trim();
  if (!url) return { status: "skipped-local", deployId: null };
  try {
    const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(15000) });
    if (!response.ok) {
      console.error("deploy-hook-failed", response.status);
      return { status: "hook-failed", deployId: null };
    }
    const body = await response.json().catch(() => null);
    const id = body?.result?.id;
    return { status: "in-progress", deployId: typeof id === "string" && id.length <= 100 ? id : null };
  } catch (error) {
    console.error("deploy-hook-error", error instanceof Error ? error.message : String(error));
    return { status: "hook-failed", deployId: null };
  }
}

/** Stores the hook result on a version row. Without the Pages API a called hook is only "triggered" (no lock). */
export const recordDeploy = (env, versionId, { status, deployId }) =>
  env.DB.prepare("UPDATE content_versions SET deploy_status = ?, deploy_id = ? WHERE id = ?")
    .bind(status === "in-progress" && !deployApiConfigured(env) ? "triggered" : status, deployId, versionId)
    .run();
