#!/usr/bin/env node
// P2c smoke test: page content (M07) and SEO / redirects (M13) drafts, against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) in the LOCAL D1 database; they are disabled again at the end.
// Draft content it changes is saved back to the original value at the end.
// Usage: npm run smoke:p2c        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { hashPassword } from "../server/lib/password.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p2c-editor@example.test";
const SUPPORT = "smoke-p2c-support@example.test";
const PASSWORD = "smoke-p2c-pass-1234";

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
console.log(`Smoke P2c against ${BASE}`);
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
    [EDITOR, "P2c 編輯者", "editor"],
    [SUPPORT, "P2c 客服", "support"],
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

const KEYS = ["pages", "seo"];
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

  console.log("Page content (M07)");
  const pages = clone(originals.pages.data);
  pages.pages.home.feedback.visible = !pages.pages.home.feedback.visible;
  pages.pages.home.intro.items.reverse();
  pages.pages.home.flow.steps.push({ id: `smoke-${now.toString(36)}`, title: "冒煙測試步驟", body: "" });
  pages.pages.service.intro.secondaryButton = null;
  let r = await putDraft(editorCookie, "pages", revisions.pages, pages);
  check("save pages draft (toggle, reorder, add step, remove button) → 200", r.status === 200 && r.data?.draft?.revision === revisions.pages + 1, JSON.stringify(r.data));
  check("saved content kept", JSON.stringify(r.data?.draft?.data) === JSON.stringify(pages));
  revisions.pages = r.data?.draft?.revision ?? revisions.pages;

  const overCases = [
    ["home hero title > 80", (p) => (p.pages.home.hero.title = "字".repeat(81)), /^pages\.home\.hero\.title$/],
    ["home intro bullet > 200", (p) => (p.pages.home.intro.items[0] = "字".repeat(201)), /^pages\.home\.intro\.items\.0$/],
    ["about paragraph > 1000", (p) => (p.pages.about.body.paragraphs[0] = "字".repeat(1001)), /^pages\.about\.body\.paragraphs\.0$/],
    ["contact lead > 600", (p) => (p.pages.contact.intro.lead = "字".repeat(601)), /^pages\.contact\.intro\.lead$/],
    ["button label > 20", (p) => (p.pages.home.hero.primaryButton.label = "字".repeat(21)), /^pages\.home\.hero\.primaryButton\.label$/],
    ["too many cards (13)", (p) => (p.pages.home.audience.cards = Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, title: "卡", body: "" }))), /^pages\.home\.audience\.cards$/],
    ["empty bullet", (p) => (p.pages.service.booking.items.push("  ")), /^pages\.service\.booking\.items\.\d+$/],
    ["button link not https", (p) => (p.pages.home.hero.primaryButton.href = "http://example.com"), /^pages\.home\.hero\.primaryButton\.href$/],
    ["javascript: link", (p) => (p.pages.home.hero.primaryButton.href = "javascript:alert(1)"), /^pages\.home\.hero\.primaryButton\.href$/],
    ["unknown field", (p) => (p.pages.home.hero.html = "<b>x</b>"), /^pages\.home\.hero\.html$/],
  ];
  for (const [name, mutate, pattern] of overCases) {
    const bad = clone(pages);
    mutate(bad);
    await expectRejected(`${name} → 400`, "pages", bad, pattern);
  }

  console.log("SEO and redirects (M13)");
  const seo = clone(originals.seo.data);
  seo.seo.faq.noindex = true;
  seo.seo.about.title = "緣起測試";
  seo.redirects = [
    { id: "smoke-a", from: "/old-service", to: "/service/" },
    { id: "smoke-b", from: "/ig", to: "https://www.instagram.com/" },
  ];
  r = await putDraft(editorCookie, "seo", revisions.seo, seo);
  check("save seo draft (noindex + redirects) → 200", r.status === 200, JSON.stringify(r.data));
  revisions.seo = r.data?.draft?.revision ?? revisions.seo;

  const redirectCases = [
    ["redirect loop (a→b→a)", [{ id: "x1", from: "/a", to: "/b/" }, { id: "x2", from: "/b", to: "/a" }], /^redirects\.\d+\.to$/],
    ["redirect to itself", [{ id: "x1", from: "/a/", to: "/a" }], /^redirects\.0\.to$/],
    ["redirect from /admin", [{ id: "x1", from: "/admin", to: "/" }], /^redirects\.0\.from$/],
    ["redirect from /api/content", [{ id: "x1", from: "/API/content", to: "/" }], /^redirects\.0\.from$/],
    ["from without leading /", [{ id: "x1", from: "old", to: "/" }], /^redirects\.0\.from$/],
    ["duplicate from (/a vs /a/)", [{ id: "x1", from: "/a", to: "/" }, { id: "x2", from: "/a/", to: "/faq/" }], /^redirects\.1\.from$/],
    ["to with space", [{ id: "x1", from: "/a", to: "/b 302" }], /^redirects\.0\.to$/],
  ];
  for (const [name, redirects, pattern] of redirectCases) {
    await expectRejected(`${name} → 400`, "seo", { ...clone(seo), redirects }, pattern);
  }
  const longTitle = clone(seo);
  longTitle.seo.home.title = "字".repeat(61);
  await expectRejected("seo title > 60 → 400", "seo", longTitle, /^seo\.home\.title$/);

  r = await call("/api/admin/drafts", { cookie: editorCookie });
  check("rejected saves left revisions unchanged", KEYS.every((key) => r.data?.modules?.find((m) => m.key === key)?.revision === revisions[key]));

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

  // ---------- cleanup: sign out and disable the test accounts ----------
  sql(`DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}));
DELETE FROM login_attempts WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});
UPDATE admin_users SET status = 'disabled' WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});`);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
