// Build-time generated root files (spec M13, §8-D): sitemap.xml, robots.txt, _redirects.
// Pure functions of the validated site content, plus an Astro integration that writes them into dist.
import { appendFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { FIXED_PAGES } from "./schema.js";

const PRIORITY = { home: "1.0", service: "0.9", contact: "0.8", about: "0.7", faq: "0.7" };
const SITEMAP_ORDER = ["home", "service", "about", "faq", "contact"];

const xmlEscape = (value) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const absolute = (siteUrl, path) => new URL(path, siteUrl).toString();

/** Indexable pages: fixed pages without noindex, published custom pages without noindex. */
export function sitemapXml(content) {
  const { siteUrl } = content.site;
  const entries = [
    ...SITEMAP_ORDER.filter((key) => !content.seo[key].noindex).map((key) => ({ path: FIXED_PAGES[key], priority: PRIORITY[key] })),
    ...content.customPages.filter((page) => page.status === "published" && !page.seo.noindex).map((page) => ({ path: `/${page.slug}/`, priority: "0.6" })),
  ];
  const urls = entries
    .map(
      ({ path, priority }) => `  <url>
    <loc>${xmlEscape(absolute(siteUrl, path))}</loc>
    <changefreq>monthly</changefreq>
    <priority>${priority}</priority>
  </url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export const robotsTxt = (content, { noindex = false } = {}) =>
  noindex
    ? `User-agent: *
Disallow: /
`
    : `User-agent: *
Allow: /

Sitemap: ${absolute(content.site.siteUrl, "/sitemap.xml")}
`;

// Test sites (SITE_NOINDEX=1 at build time): keep search engines out so they never list a copy of the real site.
const NOINDEX_HEADERS = `
# SITE_NOINDEX=1: test site, keep every page out of search engines.
/*
  X-Robots-Tag: noindex
`;

/** Cloudflare Pages `_redirects`: one "from to 301" line per redirect (schema forbids spaces in both). */
export const redirectsFile = (content) =>
  ["# Generated at build time from the admin redirects list (M13).", ...content.redirects.map((r) => `${r.from} ${r.to} 301`)].join("\n") + "\n";

/** Astro integration: writes the three files into the build output. */
export function generatedRootFiles() {
  return {
    name: "jingchuyuan:generated-root-files",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const { loadSiteContent } = await import("./load.js");
        const content = await loadSiteContent();
        const out = fileURLToPath(dir);
        await writeFile(`${out}/sitemap.xml`, sitemapXml(content));
        const noindex = process.env.SITE_NOINDEX === "1";
        await writeFile(`${out}/robots.txt`, robotsTxt(content, { noindex }));
        if (noindex) {
          await appendFile(`${out}/_headers`, NOINDEX_HEADERS);
          logger.warn("SITE_NOINDEX=1: robots.txt disallows everything and every page is sent with X-Robots-Tag: noindex");
        }
        await writeFile(`${out}/_redirects`, redirectsFile(content));
        logger.info(`sitemap.xml, robots.txt, _redirects (${content.redirects.length} redirects) generated`);
      },
    },
  };
}
