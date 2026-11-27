#!/usr/bin/env node
// P3a smoke test: media library API (M12) and public /media/:key, against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) in the LOCAL D1 database; they are disabled again at the end.
// Draft content it changes is saved back to the original value; its own uploads end up in the trash.
// Usage: npm run smoke:p3a        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hashPassword } from "../server/lib/password.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p3a-editor@example.test";
const SUPPORT = "smoke-p3a-support@example.test";
const PASSWORD = "smoke-p3a-pass-1234";

// ---------- helpers ----------
const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
function sql(command) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "-c", "wrangler.local.toml", "--json", "--command", command], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out).flatMap((r) => r.results || []);
}

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function call(path, { method = "GET", body, cookie, form } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (method !== "GET") headers.Origin = BASE;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    redirect: "manual",
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
}

async function loginAs(email) {
  const r = await call("/api/admin/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  return r.cookie;
}

function upload(cookie, bytes, { alt = "冒煙測試圖", filename = "smoke-p3a.webp", type = "image/webp" } = {}) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type }), filename);
  if (alt !== null) form.set("alt", alt);
  return call("/api/admin/media", { method: "POST", cookie, form });
}

// ---------- fixtures ----------
const validWebp = readFileSync("public/images/home/service-intro.webp"); // read only (a real WebP file)
const validJpeg = readFileSync("public/images/about/profile.webp"); // read only (really a JPEG despite the name)
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
// Well-formed WebP header padded past 2MB.
const oversize = Buffer.alloc(2 * 1024 * 1024 + 4096);
validWebp.copy(oversize, 0, 0, 30);
oversize.writeUInt32LE(oversize.length - 8, 4);

// ---------- setup ----------
console.log(`Smoke P3a against ${BASE}`);
try {
  await fetch(`${BASE}/`);
} catch {
  console.error("Local server not reachable. Start it first: npm run dev:full");
  process.exit(2);
}

const { hash, salt } = await hashPassword(PASSWORD);
const now = Date.now();
sql(
  [
    [EDITOR, "P3a 編輯者", "editor"],
    [SUPPORT, "P3a 客服", "support"],
  ]
    .map(
      ([email, name, role]) => `DELETE FROM login_attempts WHERE email = ${q(email)};
INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
VALUES (${q(email)}, ${q(name)}, ${q(role)}, ${q(hash)}, ${q(salt)}, 0, 'active', 0, ${now})
ON CONFLICT(email) DO UPDATE SET role=excluded.role, name=excluded.name, password_hash=excluded.password_hash,
  password_salt=excluded.password_salt, must_change_password=0, status='active', failed_count=0, locked_until=NULL;`,
    )
    .join("\n"),
);

let editorCookie;
let seoOriginal = null;
let seoRevision = null;
const uploadedIds = [];
try {
  editorCookie = await loginAs(EDITOR);
  const supportCookie = await loginAs(SUPPORT);

  console.log("Upload checks");
  const good = await upload(editorCookie, validWebp, { filename: "smoke-p3a-a.webp" });
  const item = good.data?.item;
  check("valid webp → 200 with key, size and dimensions", good.status === 200 && /^\/media\/[a-z0-9-]+\.webp$/.test(item?.url || "") && item.width > 0 && item.height > 0 && item.bytes === validWebp.length, JSON.stringify(good.data));
  if (item) uploadedIds.push(item.id);

  const jpg = await upload(editorCookie, validJpeg, { filename: "smoke-p3a-b.jpg", type: "image/jpeg" });
  const jpgItem = jpg.data?.item;
  check(
    "valid jpeg (no-WebP browser fallback) → 200 with .jpg key and dimensions",
    jpg.status === 200 && /^\/media\/[a-z0-9-]+\.jpg$/.test(jpgItem?.url || "") && jpgItem.width === 1280 && jpgItem.height === 720 && jpgItem.bytes === validJpeg.length,
    JSON.stringify(jpg.data),
  );
  if (jpgItem) {
    uploadedIds.push(jpgItem.id);
    const pubJpg = await fetch(`${BASE}${jpgItem.url}`);
    const pubJpgBytes = Buffer.from(await pubJpg.arrayBuffer());
    check("GET /media/<key>.jpg → 200 image/jpeg", pubJpg.status === 200 && pubJpg.headers.get("content-type") === "image/jpeg" && pubJpgBytes.equals(validJpeg));
  }
  const pngRes = await upload(editorCookie, png, { filename: "fake.webp" });
  check("png renamed .webp → 400 bad-image", pngRes.status === 400 && pngRes.data?.code === "bad-image", `${pngRes.status} ${pngRes.data?.code}`);
  const fakeJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(200, 0)]);
  const fakeJpegRes = await upload(editorCookie, fakeJpeg, { filename: "fake.jpg", type: "image/jpeg" });
  check("truncated jpeg header → 400 bad-image", fakeJpegRes.status === 400 && fakeJpegRes.data?.code === "bad-image", `${fakeJpegRes.status} ${fakeJpegRes.data?.code}`);
  const big = await upload(editorCookie, oversize, { filename: "big.webp" });
  check("over 2MB → 400 too-large", big.status === 400 && big.data?.code === "too-large", `${big.status} ${big.data?.code}`);
  const noAlt = await upload(editorCookie, validWebp, { alt: null });
  check("missing alt → 400 alt-required", noAlt.status === 400 && noAlt.data?.code === "alt-required", `${noAlt.status} ${noAlt.data?.code}`);
  const blankAlt = await upload(editorCookie, validWebp, { alt: "   " });
  check("blank alt → 400 alt-required", blankAlt.status === 400 && blankAlt.data?.code === "alt-required");
  const supportUpload = await upload(supportCookie, validWebp);
  check("support upload → 403", supportUpload.status === 403, String(supportUpload.status));
  if (supportUpload.data?.item) uploadedIds.push(supportUpload.data.item.id);

  console.log("Public /media/:key");
  const pub = await fetch(`${BASE}${item.url}`);
  const pubBytes = Buffer.from(await pub.arrayBuffer());
  check("GET /media/:key → 200 image/webp", pub.status === 200 && pub.headers.get("content-type") === "image/webp" && pubBytes.equals(validWebp));
  check("one-day cache header (not immutable)", pub.headers.get("cache-control") === "public, max-age=86400", pub.headers.get("cache-control"));
  check("unknown key → 404", (await fetch(`${BASE}/media/does-not-exist.webp`)).status === 404);

  console.log("List / edit / permissions");
  const list = await call(`/api/admin/media?q=${encodeURIComponent("smoke-p3a-a")}`, { cookie: supportCookie });
  check("support can list, search by filename finds upload", list.status === 200 && list.data.items.some((m) => m.id === item.id) && list.data.items[0].uploadedBy?.name === "P3a 編輯者");
  const patched = await call(`/api/admin/media/${item.id}`, { method: "PATCH", cookie: editorCookie, body: { alt: "冒煙測試圖（改）" } });
  check("PATCH alt → 200", patched.status === 200 && patched.data.item.alt === "冒煙測試圖（改）");
  const patchEmpty = await call(`/api/admin/media/${item.id}`, { method: "PATCH", cookie: editorCookie, body: { alt: " " } });
  check("PATCH empty alt → 400", patchEmpty.status === 400);
  const supportPatch = await call(`/api/admin/media/${item.id}`, { method: "PATCH", cookie: supportCookie, body: { alt: "x" } });
  check("support PATCH → 403", supportPatch.status === 403);
  const supportTrash = await call(`/api/admin/media/${item.id}`, { method: "DELETE", cookie: supportCookie });
  check("support trash → 403", supportTrash.status === 403);
  const searchAlt = await call(`/api/admin/media?q=${encodeURIComponent("冒煙測試圖（改）")}`, { cookie: editorCookie });
  check("search by alt finds upload", searchAlt.data?.items?.some((m) => m.id === item.id));

  console.log("Reference check");
  const seoRes = await call("/api/admin/drafts/seo", { cookie: editorCookie });
  seoOriginal = seoRes.data.draft.data;
  seoRevision = seoRes.data.draft.revision;
  const withRef = structuredClone(seoOriginal);
  withRef.seo.about.image = item.url;
  const saved = await call("/api/admin/drafts/seo", { method: "PUT", cookie: editorCookie, body: { revision: seoRevision, data: withRef } });
  check("draft accepts /media/<key> image", saved.status === 200, JSON.stringify(saved.data?.issues || saved.data));
  if (saved.status === 200) seoRevision = saved.data.draft.revision;
  const badRef = structuredClone(seoOriginal);
  badRef.seo.about.image = "/somewhere/else.webp";
  const badSave = await call("/api/admin/drafts/seo", { method: "PUT", cookie: editorCookie, body: { revision: seoRevision, data: badRef } });
  check("draft rejects image outside /images and /media", badSave.status === 400);

  const blocked = await call(`/api/admin/media/${item.id}`, { method: "DELETE", cookie: editorCookie });
  check(
    "trash referenced item → 409 with locations",
    blocked.status === 409 && blocked.data?.code === "in-use" && blocked.data.references?.some((r) => r.source === "draft" && r.location.includes("關於")),
    JSON.stringify(blocked.data),
  );
  const detail = await call(`/api/admin/media/${item.id}`, { cookie: editorCookie });
  check("GET item lists references", detail.status === 200 && detail.data.references.length > 0);

  const restoreDraft = await call("/api/admin/drafts/seo", { method: "PUT", cookie: editorCookie, body: { revision: seoRevision, data: seoOriginal } });
  check("draft restored", restoreDraft.status === 200);
  if (restoreDraft.status === 200) {
    seoRevision = restoreDraft.data.draft.revision;
    seoOriginal = null;
  }

  console.log("Trash / restore");
  // Served twice first, so the edge cache holds it; trashing must still stop it being served.
  for (let i = 0; i < 2; i++) await (await fetch(`${BASE}${item.url}`)).arrayBuffer();
  check("served image is cacheable and repeatable", (await fetch(`${BASE}${item.url}`)).status === 200);
  const trashed = await call(`/api/admin/media/${item.id}`, { method: "DELETE", cookie: editorCookie });
  check("trash unreferenced → 200", trashed.status === 200 && trashed.data.item.trashedAt > 0 && trashed.data.item.purgeAfter > trashed.data.item.trashedAt);
  check("trashed → /media 404", (await fetch(`${BASE}${item.url}`)).status === 404);
  const active = await call(`/api/admin/media?q=smoke-p3a-a`, { cookie: editorCookie });
  const bin = await call(`/api/admin/media?trashed=1&q=smoke-p3a-a`, { cookie: editorCookie });
  check("list excludes trashed; trash view includes it", !active.data.items.some((m) => m.id === item.id) && bin.data.items.some((m) => m.id === item.id));
  const preview = await fetch(`${BASE}/api/admin/media/${item.id}/file`, { headers: { Cookie: editorCookie } });
  check("admin preview of trashed item → 200", preview.status === 200 && preview.headers.get("content-type") === "image/webp");
  const restored = await call(`/api/admin/media/${item.id}/restore`, { method: "POST", cookie: editorCookie });
  check("restore → 200", restored.status === 200 && restored.data.item.trashedAt === null);
  check("restored → /media 200", (await fetch(`${BASE}${item.url}`)).status === 200);

  const audits = sql(`SELECT action FROM audit_log WHERE target = ${q(`media:${item.id}`)}`).map((r) => r.action);
  check("audit log has upload / update / trash / restore", ["media_uploaded", "media_updated", "media_trashed", "media_restored"].every((a) => audits.includes(a)), audits.join(","));
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ ${error}`);
} finally {
  // ---------- cleanup ----------
  if (seoOriginal && editorCookie) {
    const res = await call("/api/admin/drafts/seo", { method: "PUT", cookie: editorCookie, body: { revision: seoRevision, data: seoOriginal } });
    if (res.status !== 200) console.log("  ! could not restore seo draft");
  }
  for (const id of uploadedIds) {
    if (editorCookie) await call(`/api/admin/media/${id}`, { method: "DELETE", cookie: editorCookie });
  }
  sql(`UPDATE admin_users SET status = 'disabled' WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});
DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}));`);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
