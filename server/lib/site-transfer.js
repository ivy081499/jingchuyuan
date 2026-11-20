// Whole-site content export / import (spec M18 B). Export = latest published content + all drafts.
// Import only ever writes drafts (never publishes); it is validated against the shared schema first.
import { getPublishedContent, unknownKeyIssues } from "./content.js";
import { assembleDrafts } from "./publish.js";
import { CONTENT_MODULES, moduleSlice } from "../../src/lib/content/modules.js";
import { siteContentSchema } from "../../src/lib/content/schema.js";

export const EXPORT_FORMAT = "jingchuyuan-site-content";
export const EXPORT_FORMAT_VERSION = 1;

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The downloadable backup object. */
export async function buildExport(env, drafts, now = Date.now()) {
  const published = await getPublishedContent(env);
  return {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: now,
    published: {
      versionId: published.version?.id ?? null,
      publishedAt: published.version?.publishedAt ?? null,
      content: published.content,
    },
    drafts: {
      revisions: Object.fromEntries(CONTENT_MODULES.map((mod) => [mod.key, drafts.get(mod.key).revision])),
      content: assembleDrafts(drafts),
    },
  };
}

/**
 * Site content to import from an uploaded file: our export file (its drafts part), or a bare site content object.
 * @returns {{ ok: true, modules: Map<string, { data: object }> } | { ok: false, message: string, issues?: object[] }}
 */
export function parseImport(file) {
  let content = null;
  if (isPlainObject(file) && file.format === EXPORT_FORMAT) {
    if (file.formatVersion !== EXPORT_FORMAT_VERSION) return { ok: false, message: "這個檔案的格式版本不受支援" };
    content = file.drafts?.content;
  } else if (isPlainObject(file) && "schemaVersion" in file) {
    content = file;
  }
  if (!isPlainObject(content)) return { ok: false, message: "這不是本網站匯出的內容檔，請選擇「下載全站內容備份」產生的檔案" };

  const result = siteContentSchema.safeParse(content);
  if (!result.success) {
    return {
      ok: false,
      message: "檔案內容不符合網站內容規則，沒有匯入",
      issues: result.error.issues.slice(0, 50).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    };
  }
  const unknown = unknownKeyIssues(content, result.data, []);
  if (unknown.length) return { ok: false, message: "檔案裡有網站不認得的欄位，沒有匯入", issues: unknown.slice(0, 50) };

  return { ok: true, modules: new Map(CONTENT_MODULES.map((mod) => [mod.key, { data: moduleSlice(mod, result.data) }])) };
}
