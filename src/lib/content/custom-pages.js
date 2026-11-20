// M08: shared helpers for custom pages (admin UI, drafts API, build).
import { CUSTOM_SLUG_PATTERN } from "./schema.js";

export const customPagePath = (slug) => `/${slug}/`;

const samePath = (a, b) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

/**
 * Redirect list after saving custom pages (spec M08 改網址 / M13). "Live" means live on the website,
 * i.e. published in the latest published version — not "上線" in the draft. When a save changes the
 * slug of a page that is live, and the page is still "上線" in the draft, the live path gets
 * "live path → new path":
 * - redirects that pointed at the live path or the previous draft path move to the new path (no chains)
 * - an earlier redirect *from* the new path back to this page is dropped, and so is an automatic redirect
 *   from the live path once the page is renamed back to it, so renaming back works
 * Pages that were never published get no redirect (nobody can have their old URL).
 * @param {object[]} previousPages custom pages in the draft before this save
 * @param {object[]} nextPages custom pages being saved
 * @param {object[]} redirects redirects in the seo draft
 * @param {object[]} livePages custom pages of the latest published version
 * @returns {{ redirects: object[], added: { from: string, to: string }[] }}
 */
export function redirectsAfterSlugChanges(previousPages, nextPages, redirects, livePages, now = Date.now()) {
  const previous = new Map(previousPages.map((page) => [page.id, page]));
  const live = new Map(livePages.filter((page) => page.status === "published").map((page) => [page.id, page]));
  let list = redirects.map((r) => ({ ...r }));
  const added = [];
  nextPages.forEach((page, index) => {
    const before = previous.get(page.id);
    const online = live.get(page.id);
    if (typeof page.slug !== "string" || !CUSTOM_SLUG_PATTERN.test(page.slug)) return;
    if (!online || !before || page.status !== "published" || before.slug === page.slug) return;
    const livePath = customPagePath(online.slug);
    const oldPath = customPagePath(before.slug);
    const to = customPagePath(page.slug);
    const pointsHere = (path) => samePath(path, livePath) || samePath(path, oldPath);
    list = list.filter((r) => !(samePath(r.from, to) && pointsHere(r.to)));
    for (const r of list) if (pointsHere(r.to)) r.to = to;
    list = list.filter((r) => !samePath(r.from, r.to));
    if (!samePath(livePath, to) && !list.some((r) => samePath(r.from, livePath))) {
      list.push({ id: `auto-${now.toString(36)}-${index}`, from: livePath, to });
      added.push({ from: livePath, to });
    }
  });
  return { redirects: list, added };
}
