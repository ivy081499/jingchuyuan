// M08: shared helpers for custom pages (admin UI, drafts API, build).
import { CUSTOM_SLUG_PATTERN } from "./schema.js";

export const customPagePath = (slug) => `/${slug}/`;

const samePath = (a, b) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

/**
 * Redirect list after saving custom pages: every page that was live before and is
 * still live, but under a new slug, gets "old path → new path" (spec M08 改網址 / M13).
 * - redirects that pointed at the old path are pointed at the new one (no chains)
 * - an earlier automatic redirect *from* the new path back to this page is dropped,
 *   so renaming a page back to a previous slug works
 * @returns {{ redirects: object[], added: { from: string, to: string }[] }}
 */
export function redirectsAfterSlugChanges(previousPages, nextPages, redirects, now = Date.now()) {
  const previous = new Map(previousPages.map((page) => [page.id, page]));
  let list = redirects.map((r) => ({ ...r }));
  const added = [];
  nextPages.forEach((page, index) => {
    const before = previous.get(page.id);
    if (typeof page.slug !== "string" || !CUSTOM_SLUG_PATTERN.test(page.slug)) return;
    if (!before || before.status !== "published" || page.status !== "published" || before.slug === page.slug) return;
    const from = customPagePath(before.slug);
    const to = customPagePath(page.slug);
    list = list.filter((r) => !(samePath(r.from, to) && samePath(r.to, from)));
    for (const r of list) if (samePath(r.to, from)) r.to = to;
    if (!list.some((r) => samePath(r.from, from))) {
      list.push({ id: `auto-${now.toString(36)}-${index}`, from, to });
      added.push({ from, to });
    }
  });
  return { redirects: list, added };
}
