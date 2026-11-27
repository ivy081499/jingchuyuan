// Build-time content loader.
// - CONTENT_API_URL set  -> fetch published content from that URL (with CONTENT_API_TOKEN as Bearer token).
// - CONTENT_FILE set     -> read that local JSON file (local checks only, e.g. smoke:p2d).
// - otherwise            -> read content/seed.json.
// Any fetch / parse / validation failure throws, which fails `astro build`
// (Cloudflare Pages then keeps the previous deployment online).
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseSiteContent } from "./schema.js";

let cached;

async function readRaw() {
  const url = process.env.CONTENT_API_URL;

  if (url) {
    let response;
    try {
      const token = process.env.CONTENT_API_TOKEN;
      response = await fetch(url, { headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    } catch (error) {
      throw new Error(`無法取得網站內容（${url}）：${error instanceof Error ? error.message : error}`);
    }
    if (!response.ok) {
      throw new Error(`無法取得網站內容（${url}）：HTTP ${response.status}`);
    }
    const body = await response.json();
    // Accept either the bare content object or { ok, data } envelope.
    return body && typeof body === "object" && "data" in body && "ok" in body ? body.data : body;
  }

  const seedPath = resolve(process.cwd(), process.env.CONTENT_FILE || "content/seed.json");
  return JSON.parse(await readFile(seedPath, "utf8"));
}

/** @returns {Promise<import("zod").infer<typeof import("./schema.js").siteContentSchema>>} */
export function loadSiteContent() {
  cached ??= readRaw().then(parseSiteContent);
  return cached;
}

export { formatCopyright, instagramUrl, lineAppUrl, lineWebUrl, navItemHref } from "./schema.js";
