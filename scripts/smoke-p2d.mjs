#!/usr/bin/env node
// P2d smoke test: custom pages (M08) drafts incl. slug rules and automatic redirects, against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) in the LOCAL D1 database; they are disabled again at the end.
// Draft content it changes is saved back to the original value at the end. The rename check publishes once
// (local: no deploy is triggered); the versions it creates are deleted again at the end.
// Also builds the site once with a temporary content file (CONTENT_FILE) holding one live custom page.
// Usage: npm run smoke:p2d        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../server/lib/password.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p2d-editor@example.test";
const SUPPORT = "smoke-p2d-support@example.test";
const PASSWORD = "smoke-p2d-pass-1234";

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

async function call(path, { method = "GET", body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (method !== "GET") headers.Origin = BASE;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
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
const putDraft = (cookie, key, revision, data) => call(`/api/admin/drafts/${key}`, { method: "PUT", cookie, body: { revision, data } });
const clone = (value) => structuredClone(value);

// ---------- setup ----------
console.log(`Smoke P2d against ${BASE}`);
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
    [EDITOR, "P2d 編輯者", "editor"],
    [SUPPORT, "P2d 客服", "support"],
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

// Versions created by this test are deleted at the end (published content back to what it was).
const maxVersionBefore = Number(sql("SELECT COALESCE(MAX(id), 0) AS n FROM content_versions")[0].n);
const versionSeqBefore = sql("SELECT seq FROM sqlite_sequence WHERE name = 'content_versions'")[0]?.seq ?? null;

const KEYS = ["custom_pages", "seo"];
const originals = {};
const revisions = {};
let editorCookie;
try {
  editorCookie = await loginAs(EDITOR);
  const supportCookie = await loginAs(SUPPORT);

  const getDraft = async (key) => {
    const res = await call(`/api/admin/drafts/${key}`, { cookie: editorCookie });
    if (res.status !== 200) throw new Error(`GET draft ${key} failed: ${res.status}`);
    return res.data.draft;
  };
  for (const key of KEYS) {
    originals[key] = await getDraft(key);
    revisions[key] = originals[key].revision;
  }
  const hasIssue = (res, pattern) => res.status === 400 && res.data?.code === "invalid-content" && res.data.issues?.some((i) => pattern.test(i.path));
  async function expectRejected(name, key, data, pattern) {
    const res = await putDraft(editorCookie, key, revisions[key], data);
    check(name, hasIssue(res, pattern), `${res.status} ${JSON.stringify(res.data?.issues || res.data)}`);
  }

  console.log("Create custom page (M08)");
  const base = clone(originals.custom_pages.data);
  const n = base.customPages.length;
  const slug = `smoke-${now.toString(36)}`;
  const page = {
    id: `smoke-page-${now.toString(36)}`,
    title: "冒煙測試頁",
    slug,
    status: "draft",
    blocks: [
      { id: "b1", visible: true, type: "text", heading: "標題", body: "第一段\n第二段" },
      { id: "b2", visible: true, type: "cards", heading: "卡片", cards: [{ id: "c1", title: "卡一", body: "內容" }] },
      { id: "b3", visible: false, type: "list", heading: "條列", items: ["一", "二"] },
      { id: "b4", visible: true, type: "qa", heading: "問答", items: [{ id: "q1", question: "問？", answer: "答。" }] },
      { id: "b5", visible: true, type: "buttons", buttons: [{ label: "預約", href: "/contact/" }] },
      { id: "b6", visible: true, type: "image", image: { src: "/images/home/hero.webp", alt: "圖", label: "" } },
      { id: "b7", visible: true, type: "imageText", heading: "圖文", body: "說明", image: { src: "/images/home/hero.webp", alt: "圖", label: "" }, imageSide: "left" },
    ],
    seo: { title: "冒煙測試", description: "", noindex: false },
  };
  const pages = clone(base);
  pages.customPages.push(page);
  let r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, pages);
  check("create draft custom page with all 7 block types → 200", r.status === 200 && r.data?.draft?.data?.customPages?.[n]?.slug === slug, JSON.stringify(r.data));
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;

  const withSlug = (value) => {
    const bad = clone(pages);
    bad.customPages[n].slug = value;
    return bad;
  };
  const slugPath = new RegExp(`^customPages\\.${n}\\.slug$`);
  for (const [name, value] of [
    ["uppercase slug", "Smoke"],
    ["slug with space", "a b"],
    ["slug with underscore", "a_b"],
    ["slug with leading -", "-ab"],
    ["slug with Chinese", "頁面"],
    ["slug > 60", "a".repeat(61)],
    ["reserved slug admin", "admin"],
    ["reserved slug api", "api"],
    ["reserved slug media", "media"],
    ["reserved slug images", "images"],
    ["fixed page slug service", "service"],
  ]) {
    await expectRejected(`${name} → 400`, "custom_pages", withSlug(value), slugPath);
  }
  const dup = clone(pages);
  dup.customPages.push({ ...clone(page), id: "smoke-dup" });
  await expectRejected("duplicate slug → 400", "custom_pages", dup, /^customPages\.\d+\.slug$/);

  // A redirect source cannot be used as a slug.
  const seo = clone(originals.seo.data);
  seo.redirects = [...seo.redirects, { id: "smoke-src", from: `/${slug}-taken`, to: "/" }];
  r = await putDraft(editorCookie, "seo", revisions.seo, seo);
  check("save redirect /<slug>-taken → 200", r.status === 200, JSON.stringify(r.data));
  revisions.seo = r.data?.draft?.revision ?? revisions.seo;
  await expectRejected("slug equal to a redirect source → 400", "custom_pages", withSlug(`${slug}-taken`), slugPath);
  const badSeo = clone(seo);
  badSeo.redirects.push({ id: "smoke-src2", from: `/${slug}/`, to: "/" });
  await expectRejected("redirect from a custom page path → 400", "seo", badSeo, /^redirects\.\d+\.from$/);
  await expectRejected("redirect from /media → 400", "seo", { ...clone(seo), redirects: [{ id: "m1", from: "/media/x.webp", to: "/" }] }, /^redirects\.0\.from$/);

  const badBlock = clone(pages);
  badBlock.customPages[n].blocks[0].type = "html";
  await expectRejected("unknown block type → 400", "custom_pages", badBlock, new RegExp(`^customPages\\.${n}\\.blocks\\.0`));
  const badLink = clone(pages);
  badLink.customPages[n].blocks[4].buttons[0].href = "javascript:alert(1)";
  await expectRejected("javascript: button link → 400", "custom_pages", badLink, /buttons\.0\.href$/);
  const toDraftPage = clone(pages);
  toDraftPage.customPages[n].blocks[4].buttons[0].href = `/${slug}/`;
  await expectRejected("button linking to a draft custom page → 400", "custom_pages", toDraftPage, new RegExp(`^customPages\\.${n}\\.blocks\\.4\\.buttons\\.0\\.href$`));

  console.log("Rename a live page");
  const live = clone(pages);
  live.customPages[n].status = "published";
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, live);
  check("set page 上線 → 200, no redirect yet", r.status === 200 && r.data?.addedRedirects?.length === 0, JSON.stringify(r.data));
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;

  // "Live" = in the latest published version: a page that is only 上線 in the draft gets no redirect.
  const notLive = clone(live);
  notLive.customPages[n].slug = `${slug}-unpub`;
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, notLive);
  check("rename page never published → 200, no redirect", r.status === 200 && r.data?.addedRedirects?.length === 0, JSON.stringify(r.data));
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, live);
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;
  check("seo draft unchanged by renaming an unpublished page", (await getDraft("seo")).revision === revisions.seo);

  r = await call("/api/admin/publish", { method: "POST", cookie: editorCookie, body: { summary: "smoke-p2d" } });
  check("publish (local, no deploy) → page is live", r.status === 200, JSON.stringify(r.data));

  const renamed = clone(live);
  renamed.customPages[n].slug = `${slug}-new`;
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, renamed);
  check("rename live page → 200 with redirect reported", r.status === 200 && r.data?.addedRedirects?.[0]?.from === `/${slug}/` && r.data.addedRedirects[0].to === `/${slug}-new/`, JSON.stringify(r.data));
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;
  let seoNow = await getDraft("seo");
  check("seo draft got redirect old → new", seoNow.revision === revisions.seo + 1 && seoNow.data.redirects.some((x) => x.from === `/${slug}/` && x.to === `/${slug}-new/`), JSON.stringify(seoNow.data.redirects));
  revisions.seo = seoNow.revision;

  const back = clone(renamed);
  back.customPages[n].slug = slug;
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, back);
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;
  seoNow = await getDraft("seo");
  revisions.seo = seoNow.revision;
  check(
    "rename back to the live slug → 200, automatic redirect removed (no loop, nothing for the never-live slug)",
    r.status === 200 && !seoNow.data.redirects.some((x) => x.from === `/${slug}/` || x.from === `/${slug}-new/`),
    JSON.stringify(seoNow.data.redirects),
  );

  const stale = clone(back);
  stale.customPages[n].slug = `${slug}-other`;
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages - 1, stale);
  check("stale revision → 409", r.status === 409 && r.data?.code === "revision-conflict");

  const draftRename = clone(back);
  draftRename.customPages[n].status = "draft";
  draftRename.customPages[n].slug = `${slug}-draft`;
  r = await putDraft(editorCookie, "custom_pages", revisions.custom_pages, draftRename);
  check("rename while unpublishing → 200, no redirect", r.status === 200 && r.data?.addedRedirects?.length === 0, JSON.stringify(r.data));
  revisions.custom_pages = r.data?.draft?.revision ?? revisions.custom_pages;
  check("seo draft unchanged by non-live rename", (await getDraft("seo")).revision === revisions.seo);

  console.log("Permissions");
  for (const key of KEYS) {
    r = await call(`/api/admin/drafts/${key}`, { cookie: supportCookie });
    check(`support GET /drafts/${key} → 403`, r.status === 403);
    r = await putDraft(supportCookie, key, revisions[key], originals[key].data);
    check(`support PUT /drafts/${key} → 403`, r.status === 403 && r.data?.code === "forbidden");
  }
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ ${error}`);
} finally {
  console.log("Restore");
  for (const key of KEYS) {
    if (!originals[key] || !editorCookie) continue;
    const r = await putDraft(editorCookie, key, revisions[key], originals[key].data);
    const back = await call(`/api/admin/drafts/${key}`, { cookie: editorCookie });
    check(`${key} draft restored to original content`, r.status === 200 && JSON.stringify(back.data?.draft?.data) === JSON.stringify(originals[key].data));
  }

  sql(`DELETE FROM content_versions WHERE id > ${maxVersionBefore};
${versionSeqBefore === null ? "DELETE FROM sqlite_sequence WHERE name = 'content_versions'" : `UPDATE sqlite_sequence SET seq = ${versionSeqBefore} WHERE name = 'content_versions'`};`);

  // ---------- cleanup: sign out and disable the test accounts ----------
  sql(`DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}));
DELETE FROM login_attempts WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});
UPDATE admin_users SET status = 'disabled' WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});`);
}

// ---------- build check: temporary content file with one live and one draft custom page ----------
console.log("Build with a live custom page (CONTENT_FILE)");
const tmp = mkdtempSync(join(tmpdir(), "smoke-p2d-"));
try {
  const content = JSON.parse(readFileSync("content/seed.json", "utf8"));
  const blocks = [
    { id: "b1", visible: true, type: "text", heading: "冒煙標題", body: "第一行\n第二行" },
    { id: "b2", visible: false, type: "list", heading: "隱藏區塊", items: ["x"] },
    { id: "b3", visible: true, type: "buttons", buttons: [{ label: "預約", href: "/contact/" }] },
  ];
  content.customPages = [
    { id: "live", title: "冒煙上線頁", slug: "smoke-live", status: "published", blocks, seo: { title: "冒煙上線頁", description: "", noindex: false } },
    { id: "hidden", title: "不收錄頁", slug: "smoke-noindex", status: "published", blocks: [], seo: { title: "", description: "", noindex: true } },
    { id: "draft", title: "冒煙草稿頁", slug: "smoke-draft", status: "draft", blocks, seo: { title: "", description: "", noindex: false } },
    { id: "arch", title: "冒煙封存頁", slug: "smoke-archived", status: "archived", blocks, seo: { title: "", description: "", noindex: false } },
  ];
  writeFileSync(join(tmp, "content.json"), JSON.stringify(content));
  const out = join(tmp, "dist");
  execFileSync("npx", ["astro", "build", "--outDir", out], { env: { ...process.env, CONTENT_FILE: join(tmp, "content.json") }, stdio: ["ignore", "ignore", "pipe"] });
  const html = existsSync(join(out, "smoke-live/index.html")) ? readFileSync(join(out, "smoke-live/index.html"), "utf8") : "";
  const sitemap = readFileSync(join(out, "sitemap.xml"), "utf8");
  check("live page generated with its blocks", html.includes("冒煙上線頁") && html.includes("冒煙標題") && html.includes('class="button"'));
  check("hidden block not rendered", html !== "" && !html.includes("隱藏區塊"));
  check("live page in sitemap", sitemap.includes("/smoke-live/</loc>"));
  check("noindex page generated, robots noindex, not in sitemap", /noindex/.test(readFileSync(join(out, "smoke-noindex/index.html"), "utf8")) && !sitemap.includes("smoke-noindex"));
  check("draft / archived pages not generated", !existsSync(join(out, "smoke-draft")) && !existsSync(join(out, "smoke-archived")));
  check("draft / archived pages not in sitemap", !sitemap.includes("smoke-draft") && !sitemap.includes("smoke-archived"));
  const notFound = existsSync(join(out, "404.html")) ? readFileSync(join(out, "404.html"), "utf8") : "";
  check("404.html generated with noindex", notFound.includes('content="noindex, follow"') && !sitemap.includes("404"));
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ build check: ${error}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
