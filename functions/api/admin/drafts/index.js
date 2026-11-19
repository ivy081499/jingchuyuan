// GET /api/admin/drafts — draft modules the user may edit, with revision info and
// whether each differs from the published content (spec M16, §6).
import { canonicalJson, getPublishedContent, loadDrafts, normalizeContent } from "../../../../server/lib/content.js";
import { getAuth, requirePermission } from "../../../../server/lib/guard.js";
import { ok } from "../../../../server/lib/http.js";
import { hasPermission } from "../../../../src/lib/admin/permissions.js";
import { CONTENT_MODULES, moduleSlice } from "../../../../src/lib/content/modules.js";

export async function onRequestGet(context) {
  const denied = requirePermission(context, "content.edit");
  if (denied) return denied;
  const { role } = getAuth(context).user;

  const drafts = await loadDrafts(context.env);
  const { content, version } = await getPublishedContent(context.env);
  const published = normalizeContent(content);

  const modules = CONTENT_MODULES.filter((mod) => hasPermission(role, mod.permission)).map((mod) => {
    const draft = drafts.get(mod.key);
    return {
      key: mod.key,
      label: mod.label,
      revision: draft.revision,
      updatedAt: draft.updatedAt,
      updatedBy: draft.updatedBy,
      changed: canonicalJson(draft.data) !== canonicalJson(moduleSlice(mod, published)),
    };
  });

  return ok({ modules, published: version });
}
