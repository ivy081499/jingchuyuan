#!/usr/bin/env node
// P2a smoke test: drafts API + /api/content, against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) in the LOCAL D1 database. Draft content it
// changes is saved back to the original value at the end.
// Usage: npm run smoke:p2a        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import http from "node:http";
import { hashPassword } from "../server/lib/password.js";
import { CONTENT_MODULES } from "../src/lib/content/modules.js";
import { siteContentSchema } from "../src/lib/content/schema.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p2a-editor@example.test";
const SUPPORT = "smoke-p2a-support@example.test";
const PASSWORD = "smoke-p2a-pass-1234";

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

async function call(path, { method = "GET", body, cookie, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (method !== "GET") headers.Origin = BASE;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data, headers: res.headers, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
}

// GET with a different Host header (node:http; fetch() does not allow overriding Host).
function rawGet(path, hostHeader) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    http
      .get({ hostname: url.hostname, port: url.port, path: url.pathname, headers: { Host: hostHeader } }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode }));
      })
      .on("error", reject);
  });
}

async function loginAs(email) {
  const r = await call("/api/admin/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  return r.cookie;
}
const putDraft = (cookie, key, revision, data) => call(`/api/admin/drafts/${key}`, { method: "PUT", cookie, body: { revision, data } });
const clone = (value) => structuredClone(value);

// ---------- setup ----------
console.log(`Smoke P2a against ${BASE}`);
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
    [EDITOR, "P2a 編輯者", "editor"],
    [SUPPORT, "P2a 客服", "support"],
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
const editorCookie = await loginAs(EDITOR);
const supportCookie = await loginAs(SUPPORT);

// ---------- tests ----------
console.log("Unauthenticated");
let r = await call("/api/admin/drafts");
check("GET /drafts without login → 401", r.status === 401 && r.data?.code === "unauthorized");
r = await call("/api/admin/drafts/site", { method: "PUT", body: { revision: 1, data: {} } });
check("PUT /drafts/site without login → 401", r.status === 401);

console.log("List / get");
r = await call("/api/admin/drafts", { cookie: editorCookie });
check("GET /drafts → 200", r.status === 200 && Array.isArray(r.data?.modules), JSON.stringify(r.data));
const keys = (r.data?.modules || []).map((m) => m.key);
check("list has site + nav with revision info", keys.includes("site") && keys.includes("nav") && r.data.modules.every((m) => Number.isInteger(m.revision) && typeof m.changed === "boolean"));
check("editor does not see super-admin-only module", !keys.includes("contact_form"));
const [{ n: draftRows }] = sql("SELECT COUNT(*) AS n FROM content_drafts");
check("drafts initialized once per module (idempotent)", draftRows === CONTENT_MODULES.length, String(draftRows));

r = await call("/api/admin/drafts/site", { cookie: editorCookie });
check("GET /drafts/site → 200 with data", r.status === 200 && typeof r.data?.draft?.data?.site?.brandName === "string");
check("GET /drafts/site also returns the published module", typeof r.data?.published?.site?.brandName === "string");
const original = r.data.draft;
r = await call("/api/admin/drafts/nope", { cookie: editorCookie });
check("GET unknown module → 404", r.status === 404);

console.log("Save / conflict");
const edited = clone(original.data);
edited.site.footerTagline = `冒煙測試 ${now}`;
r = await putDraft(editorCookie, "site", original.revision, edited);
check("PUT with current revision → 200, revision +1", r.status === 200 && r.data?.draft?.revision === original.revision + 1, JSON.stringify(r.data));
check("saved data returned", r.data?.draft?.data?.site?.footerTagline === edited.site.footerTagline && r.data?.draft?.updatedBy?.name === "P2a 編輯者");
let savedRevision = r.data?.draft?.revision;
r = await call("/api/admin/drafts", { cookie: editorCookie });
check("list marks site as changed from published", r.data?.modules?.find((m) => m.key === "site")?.changed === true);

r = await putDraft(editorCookie, "site", original.revision, original.data);
check("PUT with stale revision → 409 revision-conflict", r.status === 409 && r.data?.code === "revision-conflict" && r.data?.current?.revision === savedRevision);
check("409 message is a clear Chinese message", /修改過/.test(r.data?.message || ""), r.data?.message);
r = await call("/api/admin/drafts/site", { cookie: editorCookie });
check("stale save did not overwrite", r.data?.draft?.data?.site?.footerTagline === edited.site.footerTagline);

console.log("Schema rejection");
const empty = clone(edited);
empty.site.brandName = "";
r = await putDraft(editorCookie, "site", savedRevision, empty);
check("empty brand name → 400 invalid-content", r.status === 400 && r.data?.code === "invalid-content" && r.data.issues?.some((i) => i.path === "site.brandName"), JSON.stringify(r.data));
const tooLong = clone(edited);
tooLong.site.brandName = "字".repeat(21);
r = await putDraft(editorCookie, "site", savedRevision, tooLong);
check("brand name > 20 chars → 400", r.status === 400);
const unknownField = clone(edited);
unknownField.site.hacker = "x";
r = await putDraft(editorCookie, "site", savedRevision, unknownField);
check("unknown nested key → 400", r.status === 400 && r.data.issues?.some((i) => i.path === "site.hacker"), JSON.stringify(r.data));
r = await putDraft(editorCookie, "site", savedRevision, { ...edited, nav: [] });
check("unknown top-level key → 400", r.status === 400 && r.data.issues?.some((i) => i.path === "nav"));
r = await putDraft(editorCookie, "site", savedRevision, "not-an-object");
check("non-object data → 400", r.status === 400);
const badSocial = clone(edited);
badSocial.site.socialLinks = [{ id: "fb", name: "FB", url: "http://example.com" }];
r = await putDraft(editorCookie, "site", savedRevision, badSocial);
check("non-https social link → 400", r.status === 400);

r = await call("/api/admin/drafts/nav", { cookie: editorCookie });
const nav = r.data.draft;
const badNav = clone(nav.data);
badNav.nav.push({ id: "ghost", kind: "custom", slug: "no-such-page", label: "不存在", visible: true });
r = await putDraft(editorCookie, "nav", nav.revision, badNav);
check("menu item to unpublished page → 400", r.status === 400 && r.data.issues?.some((i) => i.path.startsWith("nav.")), JSON.stringify(r.data));
r = await call("/api/admin/drafts/nav", { cookie: editorCookie });
check("rejected saves leave revision unchanged", r.data?.draft?.revision === nav.revision);

console.log("Permissions");
r = await call("/api/admin/drafts", { cookie: supportCookie });
check("support GET /drafts → 403", r.status === 403);
r = await putDraft(supportCookie, "site", savedRevision, edited);
check("support PUT /drafts/site → 403", r.status === 403 && r.data?.code === "forbidden");
r = await call("/api/admin/drafts/contact_form", { cookie: editorCookie });
check("editor GET super-admin-only module → 403", r.status === 403);

console.log("Audit");
const audits = sql(`SELECT a.action, a.target FROM audit_log a JOIN admin_users u ON u.id = a.actor_id WHERE u.email = ${q(EDITOR)} AND a.action = 'draft_saved' AND a.at >= ${now}`);
check("audit_log has draft_saved for draft:site", audits.some((a) => a.target === "draft:site"));

console.log("Discard (放棄草稿)");
r = await call("/api/admin/drafts/site", { cookie: editorCookie });
r = await call("/api/admin/drafts/site", { method: "PUT", cookie: editorCookie, body: { revision: r.data.draft.revision, data: r.data.published, discard: true } });
check("discard → draft equals the published module", r.status === 200 && r.data.message === "已恢復成網站上目前的內容", JSON.stringify(r.data).slice(0, 200));
savedRevision = r.data.draft.revision;
check(
  "discard is audited as such",
  sql(`SELECT summary FROM audit_log WHERE action = 'draft_saved' AND target = 'draft:site' AND at >= ${now} ORDER BY id DESC LIMIT 1`)[0]?.summary.startsWith("放棄草稿，恢復為線上內容：全站設定"),
);

console.log("Restore");
r = await putDraft(editorCookie, "site", savedRevision, original.data);
check("save original back → 200", r.status === 200);
r = await call("/api/admin/drafts", { cookie: editorCookie });
check("site no longer differs from published", r.data?.modules?.find((m) => m.key === "site")?.changed === false);

console.log("Public content");
r = await call("/api/content");
check("GET /api/content → 200", r.status === 200 && r.data?.ok === true);
check("/api/content passes the shared schema", siteContentSchema.safeParse(r.data?.data).success);
const cacheControl = r.headers.get("cache-control") || "";
const etag = r.headers.get("etag");
check("/api/content not shared-cacheable, has ETag", /private/.test(cacheControl) && !/public/.test(cacheControl) && Boolean(etag), cacheControl);
r = await call("/api/content", { headers: { "If-None-Match": etag } });
check("If-None-Match → 304", r.status === 304);
// Without CONTENT_API_TOKEN only localhost may read the snapshot (it holds hidden / unconsented items).
r = await rawGet("/api/content", "jingchuyuan.example.test");
check("/api/content from a non-local host without token → 401", r.status === 401, String(r.status));

// ---------- cleanup ----------
sql(`DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}));
DELETE FROM login_attempts WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});`);

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
