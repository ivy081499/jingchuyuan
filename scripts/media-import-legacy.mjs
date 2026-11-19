#!/usr/bin/env node
// Imports the existing public/images/**/*.webp files into the LOCAL media library (R2 + D1 `media`), spec M12 初始化.
// - LOCAL ONLY: bindings come from wrangler.local.toml through getPlatformProxy (local simulation, never remote).
// - Original files are only read, never changed or removed.
// - Idempotent: each file gets a fixed key (legacy-<folder>-<name>.webp); existing rows are left as they are.
// - Files whose content is not really WebP (some are JPEG / AVIF despite the .webp name) are converted to WebP
//   in memory with sharp (longest side ≤ 2400px, quality 82), the same rules as browser uploads.
// - Seed content is NOT switched to the imported media; it keeps using /images/... paths.
// Usage: npm run media:import-legacy
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { getPlatformProxy } from "wrangler";
import { parseWebp } from "../server/lib/webp.js";

const ROOT = "public/images";
const MAX_BYTES = 2 * 1024 * 1024;

const listWebp = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listWebp(path);
    return entry.isFile() && entry.name.toLowerCase().endsWith(".webp") ? [path] : [];
  });

// Alt text from the seed content where the file is used.
const seed = JSON.parse(readFileSync("content/seed.json", "utf8"));
const altBySrc = new Map();
(function walk(value) {
  if (Array.isArray(value)) value.forEach(walk);
  else if (value && typeof value === "object") {
    if (typeof value.src === "string" && typeof value.alt === "string" && value.alt.trim() && !altBySrc.has(value.src)) altBySrc.set(value.src, value.alt.trim());
    Object.values(value).forEach(walk);
  }
})(seed);

async function toWebp(bytes) {
  const info = parseWebp(bytes);
  if (info) return { bytes, ...info, converted: false };
  const { default: sharp } = await import("sharp");
  const out = await sharp(bytes).rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  const converted = new Uint8Array(out);
  const convertedInfo = parseWebp(converted);
  if (!convertedInfo) throw new Error("conversion did not produce a valid WebP file");
  return { bytes: converted, ...convertedInfo, converted: true };
}

const { env, dispose } = await getPlatformProxy({ configPath: "wrangler.local.toml" });
let imported = 0;
let existing = 0;
let failed = 0;
try {
  for (const file of listWebp(ROOT).sort()) {
    const rel = relative(ROOT, file).split("\\").join("/"); // e.g. home/hero.webp
    const key = `legacy-${rel.replace(/\.webp$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.webp`;
    const src = `/images/${rel}`;
    const row = await env.DB.prepare("SELECT id FROM media WHERE r2_key = ?").bind(key).first();
    const hasObject = Boolean(await env.MEDIA.head(key));
    if (row && hasObject) {
      existing++;
      console.log(`  = ${src} already imported (${key})`);
      continue;
    }
    try {
      const image = await toWebp(new Uint8Array(readFileSync(file)));
      if (image.bytes.length > MAX_BYTES) throw new Error(`still ${image.bytes.length} bytes after conversion (> 2MB)`);
      await env.MEDIA.put(key, image.bytes, { httpMetadata: { contentType: "image/webp" } });
      if (!row) {
        await env.DB.prepare("INSERT INTO media (r2_key, filename, alt, width, height, bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)")
          .bind(key, rel, altBySrc.get(src) || rel, image.width, image.height, image.bytes.length, Date.now())
          .run();
      }
      imported++;
      console.log(`  + ${src} → /media/${key} (${image.width}×${image.height}${image.converted ? ", converted to real WebP" : ""})`);
    } catch (error) {
      failed++;
      console.log(`  ✗ ${src}: ${error instanceof Error ? error.message : error}`);
    }
  }
} finally {
  await dispose();
}
console.log(`\n${imported} imported, ${existing} already there, ${failed} failed (local only; original files untouched)`);
process.exit(failed ? 1 : 0);
