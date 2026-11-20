// Site content storage: published versions (content_versions) and per-module drafts
// (content_drafts). Validation always uses the shared schema in src/lib/content.
import seed from "../../content/seed.json";
import { CONTENT_MODULES, moduleSlice } from "../../src/lib/content/modules.js";
import { siteContentSchema } from "../../src/lib/content/schema.js";

/**
 * Latest published content, or the seed content when nothing has been published yet.
 * @returns {Promise<{ content: object, version: { id: number, publishedAt: number } | null }>}
 */
export async function getPublishedContent(env) {
  const row = await env.DB.prepare("SELECT id, data, published_at FROM content_versions ORDER BY id DESC LIMIT 1").first();
  if (!row) return { content: seed, version: null };
  return { content: JSON.parse(row.data), version: { id: row.id, publishedAt: row.published_at } };
}

/** Published content normalized by the schema (defaults filled), for comparisons. */
export function normalizeContent(content) {
  const result = siteContentSchema.safeParse(content);
  return result.success ? result.data : content;
}

/**
 * Creates any missing draft rows from the published content (seed content when
 * nothing is published). Idempotent: existing rows are never touched.
 */
export async function ensureDrafts(env) {
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM content_drafts").first();
  if (n >= CONTENT_MODULES.length) return;

  const content = normalizeContent((await getPublishedContent(env)).content);
  const now = Date.now();
  const insert = env.DB.prepare(
    "INSERT OR IGNORE INTO content_drafts (module_key, data, revision, updated_at, updated_by) VALUES (?, ?, 1, ?, NULL)",
  );
  await env.DB.batch(CONTENT_MODULES.map((mod) => insert.bind(mod.key, JSON.stringify(moduleSlice(mod, content)), now)));
}

/** @returns {Promise<Map<string, { key, data, revision, updatedAt, updatedBy }>>} */
export async function loadDrafts(env) {
  await ensureDrafts(env);
  const { results } = await env.DB.prepare(
    `SELECT d.module_key, d.data, d.revision, d.updated_at, d.updated_by, u.name AS updated_by_name, u.email AS updated_by_email
       FROM content_drafts d LEFT JOIN admin_users u ON u.id = d.updated_by`,
  ).all();
  return new Map(results.map((row) => [row.module_key, toDraft(row)]));
}

export function toDraft(row) {
  return {
    key: row.module_key,
    data: JSON.parse(row.data),
    revision: row.revision,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by == null ? null : { id: row.updated_by, name: row.updated_by_name || row.updated_by_email || "" },
  };
}

/** JSON with sorted object keys, so equal content compares equal regardless of key order. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Keys present in the input but dropped by the schema (zod strips unknown keys).
export function unknownKeyIssues(input, parsed, path) {
  const issues = [];
  if (isPlainObject(input) && isPlainObject(parsed)) {
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(parsed, key)) issues.push({ path: [...path, key].join("."), message: `不認得的欄位：${key}` });
      else issues.push(...unknownKeyIssues(input[key], parsed[key], [...path, key]));
    }
  } else if (Array.isArray(input) && Array.isArray(parsed)) {
    input.forEach((item, index) => issues.push(...unknownKeyIssues(item, parsed[index], [...path, index])));
  }
  return issues;
}

/**
 * Validates one module's draft data in the context of all other drafts (so
 * cross-module rules such as "menus may only point at published pages" hold).
 * @returns {{ ok: true, data: object } | { ok: false, issues: { path: string, message: string }[] }}
 */
export function validateModuleDraft(mod, data, drafts) {
  if (!isPlainObject(data)) return { ok: false, issues: [{ path: "", message: "資料格式錯誤" }] };
  const issues = [];
  for (const key of Object.keys(data)) {
    if (!mod.contentKeys.includes(key)) issues.push({ path: key, message: `不認得的欄位：${key}` });
  }
  for (const key of mod.contentKeys) {
    if (!Object.hasOwn(data, key)) issues.push({ path: key, message: `缺少欄位：${key}` });
  }
  if (issues.length) return { ok: false, issues };

  const content = { schemaVersion: 1 };
  for (const other of CONTENT_MODULES) {
    Object.assign(content, other.key === mod.key ? data : drafts.get(other.key)?.data);
  }

  const result = siteContentSchema.safeParse(content);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.slice(0, 50).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    };
  }

  const parsed = moduleSlice(mod, result.data);
  const unknown = unknownKeyIssues(data, parsed, []);
  if (unknown.length) return { ok: false, issues: unknown.slice(0, 50) };
  return { ok: true, data: parsed };
}
