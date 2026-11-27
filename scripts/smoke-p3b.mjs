#!/usr/bin/env node
// P3b smoke test: diff / publish / versions / restore / deploy status (M16), against LOCAL `wrangler pages dev`
// (npm run dev:full) WITHOUT DEPLOY_HOOK_URL, so no deploy is ever triggered (status "skipped-local").
// Uses only test accounts (*@example.test) in the LOCAL D1 database; they are disabled again at the end.
// Cleanup: drafts are saved back to their original content, every version this test created is deleted and
// any older version pruned by the test is put back, so /api/content and the drafts end as they started.
// Precondition: drafts equal the published content (nothing unpublished) when the test starts.
// Usage: npm run smoke:p3b        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../server/lib/password.js";
import { CONTENT_MODULES } from "../src/lib/content/modules.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p3b-editor@example.test";
const SUPPORT = "smoke-p3b-support@example.test";
const SUPER = "smoke-p3b-super@example.test";
const PASSWORD = "smoke-p3b-pass-1234";

// ---------- helpers ----------
// Same as server/lib/content.js canonicalJson (that module imports JSON, which plain node cannot).
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
// Long statements (whole-site JSON) go through a temporary .sql file instead of the command line.
function sql(command) {
  const dir = command.length > 20000 ? mkdtempSync(join(tmpdir(), "smoke-p3b-")) : null;
  const input = dir ? ["--file", join(dir, "q.sql")] : ["--command", command];
  if (dir) writeFileSync(input[1], command);
  try {
    const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "-c", "wrangler.local.toml", "--json", ...input], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
    });
    return JSON.parse(out).flatMap((r) => r.results || []);
  } catch (error) {
    throw new Error(`SQL failed: ${command.slice(0, 120)}… ${String(error.stderr || "").slice(0, 300)}`);
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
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

const getContent = async () => (await fetch(`${BASE}/api/content`)).json();
const getDraft = async (cookie, key) => (await call(`/api/admin/drafts/${key}`, { cookie })).data.draft;
async function editFaq(cookie, mutate) {
  const draft = await getDraft(cookie, "faqs");
  const data = structuredClone(draft.data);
  mutate(data);
  const r = await call("/api/admin/drafts/faqs", { method: "PUT", cookie, body: { revision: draft.revision, data } });
  if (r.status !== 200) throw new Error(`faq save failed: ${JSON.stringify(r.data)}`);
  return data;
}
const publish = (cookie, summary) => call("/api/admin/publish", { method: "POST", cookie, body: summary === undefined ? {} : { summary } });
const allChanges = (diff) => (diff.data?.modules || []).flatMap((m) => m.changes.map((c) => ({ ...c, module: m.module })));

// ---------- setup ----------
console.log(`Smoke P3b against ${BASE}`);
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
    [EDITOR, "P3b 編輯者", "editor"],
    [SUPPORT, "P3b 客服", "support"],
    [SUPER, "P3b 超管", "super_admin"],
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

// Snapshot of the versions table, to put back anything the test prunes and remove what it adds.
const versionsBefore = sql("SELECT id, data, summary, published_at, published_by, deploy_status, deploy_id, deploy_started_at FROM content_versions ORDER BY id");
const maxIdBefore = Number(sql("SELECT COALESCE(MAX(id), 0) AS n FROM content_versions")[0].n);
const seqBefore = sql("SELECT seq FROM sqlite_sequence WHERE name = 'content_versions'")[0]?.seq ?? null;
const contentBefore = await getContent();

let superCookie;
let originalDrafts = null;
try {
  const editorCookie = await loginAs(EDITOR);
  const supportCookie = await loginAs(SUPPORT);
  superCookie = await loginAs(SUPER);
  originalDrafts = new Map();
  for (const mod of CONTENT_MODULES) originalDrafts.set(mod.key, (await getDraft(superCookie, mod.key)).data);

  console.log("Permissions");
  check("support publish → 403", (await publish(supportCookie, "x")).status === 403);
  check("support diff → 403", (await call("/api/admin/diff", { cookie: supportCookie })).status === 403);
  check("support versions → 403", (await call("/api/admin/versions", { cookie: supportCookie })).status === 403);
  check("editor redeploy → 403", (await call("/api/admin/redeploy", { method: "POST", cookie: editorCookie, body: {} })).status === 403);
  check("no login publish → 401", (await call("/api/admin/publish", { method: "POST", body: {} })).status === 401);

  console.log("Diff");
  const diff0 = await call("/api/admin/diff", { cookie: editorCookie });
  if (diff0.data?.changedCount !== 0) throw new Error(`precondition: drafts must equal published content first (${JSON.stringify(diff0.data?.modules?.map((m) => m.module))})`);
  check("diff empty at start", diff0.status === 200 && diff0.data.changedCount === 0);

  const originalQuestion = originalDrafts.get("faqs").faqs[0].question;
  const faqId = originalDrafts.get("faqs").faqs[0].id;
  const q1 = `${originalQuestion}（P3b-1）`;
  await editFaq(editorCookie, (d) => (d.faqs[0].question = q1));
  const diff1 = await call("/api/admin/diff", { cookie: editorCookie });
  const c1 = allChanges(diff1).find((c) => c.path === `faqs.${faqId}.question`);
  check("diff shows edited field old → new", diff1.data.changedCount === 1 && c1?.old === originalQuestion && c1?.new === q1, JSON.stringify(diff1.data.modules));
  check("diff has readable label", c1?.label?.startsWith("常見問題 › 「") && c1.label.endsWith("› 問題"), c1?.label);
  const drafts1 = await call("/api/admin/drafts", { cookie: editorCookie });
  check("drafts list marks faqs changed", drafts1.data.modules.find((m) => m.key === "faqs")?.changed === true);

  console.log("Publish");
  check("summary over 200 → 400", (await publish(editorCookie, "字".repeat(201))).data?.code === "summary-too-long");
  const pub1 = await publish(editorCookie, "冒煙測試第一版");
  check("publish → 200 skipped-local (no hook locally)", pub1.status === 200 && pub1.data.version?.deployStatus === "skipped-local", JSON.stringify(pub1.data));
  const v1 = pub1.data.version?.id;
  const content1 = await getContent();
  check("/api/content serves new version", content1.version?.id === v1 && content1.data.faqs.find((f) => f.id === faqId)?.question === q1);
  check("diff empty after publish", (await call("/api/admin/diff", { cookie: editorCookie })).data.changedCount === 0);
  check("publish without changes → 400 no-changes", (await publish(editorCookie)).data?.code === "no-changes");

  const q2 = `${originalQuestion}（P3b-2）`;
  await editFaq(editorCookie, (d) => (d.faqs[0].question = q2));
  // 表單文字 (super admin only) also changes in v2, so restoring v1 touches a module editors may not edit.
  const formDraft = await getDraft(superCookie, "contact_form");
  const formData2 = structuredClone(formDraft.data);
  formData2.contactForm.submitLabel = "P3b 送出";
  const formSave = await call("/api/admin/drafts/contact_form", { method: "PUT", cookie: superCookie, body: { revision: formDraft.revision, data: formData2 } });
  if (formSave.status !== 200) throw new Error(`contact_form save failed: ${JSON.stringify(formSave.data)}`);
  const pub2 = await publish(editorCookie, "冒煙測試第二版");
  const v2 = pub2.data.version?.id;
  check("second publish → 200", pub2.status === 200 && v2 > v1);

  console.log("Versions list");
  const list = await call("/api/admin/versions", { cookie: editorCookie });
  const [top, next] = list.data?.versions || [];
  check(
    "newest first with time, publisher, summary, deploy status",
    top?.id === v2 && next?.id === v1 && top.summary === "冒煙測試第二版" && top.publishedBy?.name === "P3b 編輯者" && top.publishedAt > 0 && top.deployStatus === "skipped-local",
    JSON.stringify(list.data?.versions?.slice(0, 2)),
  );

  console.log("Restore");
  const faqRevBefore = (await getDraft(editorCookie, "faqs")).revision;
  const restore = await call(`/api/admin/versions/${v1}/restore`, { method: "POST", cookie: editorCookie });
  check("restore v1 → 200, faqs restored", restore.status === 200 && restore.data.restoredModules?.join() === "faqs", JSON.stringify(restore.data));
  check("editor restore skips 表單文字", restore.data.skippedModules?.join() === "contact_form" && (await getDraft(superCookie, "contact_form")).data.contactForm.submitLabel === "P3b 送出", JSON.stringify(restore.data));
  const faqAfter = await getDraft(editorCookie, "faqs");
  check("restore bumps revision", faqAfter.revision === faqRevBefore + 1 && faqAfter.data.faqs[0].question === q1);
  check("restore does not publish", (await getContent()).version?.id === v2);
  const diff2 = allChanges(await call("/api/admin/diff", { cookie: editorCookie }));
  check("diff shows reversal (v2 → v1 value)", diff2.length === 1 && diff2[0].old === q2 && diff2[0].new === q1, JSON.stringify(diff2));
  const superRestore = await call(`/api/admin/versions/${v1}/restore`, { method: "POST", cookie: superCookie });
  check("super admin restore includes 表單文字", superRestore.status === 200 && superRestore.data.restoredModules?.join() === "contact_form" && !superRestore.data.skippedModules?.length, JSON.stringify(superRestore.data));
  check("restore unknown id → 404", (await call("/api/admin/versions/999999999/restore", { method: "POST", cookie: editorCookie })).status === 404);
  const pub3 = await publish(editorCookie, "還原第一版");
  const content3 = await getContent();
  check("publish restored content → /api/content back to v1 content", pub3.status === 200 && canonicalJson(content3.data) === canonicalJson(content1.data));

  console.log("Deploy status / in-progress guard");
  const status = await call("/api/admin/deploy-status", { cookie: editorCookie });
  check("deploy-status → unknown / not-configured locally", status.status === 200 && status.data.configured === false && status.data.status === "unknown" && status.data.reason === "not-configured" && status.data.latest?.id === pub3.data.version.id);
  sql(`UPDATE content_versions SET deploy_status = 'in-progress', deploy_started_at = ${Date.now()} WHERE id = ${pub3.data.version.id}`);
  await editFaq(editorCookie, (d) => (d.faqs[0].question = `${originalQuestion}（P3b-3）`));
  const busy = await publish(editorCookie);
  check("publish while deploying → 409", busy.status === 409 && busy.data?.code === "deploy-in-progress");
  check("deploy-status reports in progress", (await call("/api/admin/deploy-status", { cookie: editorCookie })).data.inProgress === true);
  check("redeploy while deploying → 409", (await call("/api/admin/redeploy", { method: "POST", cookie: superCookie, body: {} })).status === 409);
  sql(`UPDATE content_versions SET deploy_started_at = ${Date.now() - 16 * 60 * 1000} WHERE id = ${pub3.data.version.id}`);
  const stale = await publish(editorCookie);
  check("deploy older than 15 min → treated as unknown, publish allowed", stale.status === 200);
  check("stale deploy marked unknown", sql(`SELECT deploy_status FROM content_versions WHERE id = ${pub3.data.version.id}`)[0]?.deploy_status === "unknown");
  const redeploy = await call("/api/admin/redeploy", { method: "POST", cookie: superCookie, body: {} });
  check("super admin redeploy → 200 skipped-local", redeploy.status === 200 && redeploy.data.version?.deployStatus === "skipped-local");
  // A failed deploy can be retried by anyone who may publish; otherwise redeploy stays super admin only.
  check("editor redeploy of a deployed version → 403", (await call("/api/admin/redeploy", { method: "POST", cookie: editorCookie, body: {} })).status === 403);
  const latestId = stale.data.version.id;
  sql(`UPDATE content_versions SET deploy_status = 'hook-failed' WHERE id = ${latestId}`);
  const retry = await call("/api/admin/redeploy", { method: "POST", cookie: editorCookie, body: {} });
  check("editor redeploy of a failed deploy → 200", retry.status === 200 && retry.data.version?.id === latestId, JSON.stringify(retry.data));
  sql(`UPDATE content_versions SET deploy_status = 'failure' WHERE id = ${latestId}`);
  check("support redeploy of a failed deploy → 403", (await call("/api/admin/redeploy", { method: "POST", cookie: supportCookie, body: {} })).status === 403);
  sql(`UPDATE content_versions SET deploy_status = 'skipped-local' WHERE id = ${latestId}`);

  console.log("Validation");
  // A menu item pointing at a custom page that does not exist breaks the whole-site rules.
  sql(`UPDATE content_drafts SET data = json_set(data, '$.nav[#]', json('{"id":"smoke-bad","kind":"custom","slug":"does-not-exist","label":"x","visible":true}')) WHERE module_key = 'nav'`);
  const invalid = await publish(editorCookie);
  check("invalid drafts → 400 with issues, nothing published", invalid.status === 400 && invalid.data?.code === "invalid-content" && invalid.data.issues?.length > 0, JSON.stringify(invalid.data).slice(0, 300));
  sql(`UPDATE content_drafts SET data = ${q(JSON.stringify(originalDrafts.get("nav")))} WHERE module_key = 'nav'`);
  // An image that is no longer in the media library (e.g. restored from an old version after it was purged).
  sql(`UPDATE content_drafts SET data = json_set(data, '$.site.defaultSeo.image', '/media/zz-smoke-p3b-missing.webp') WHERE module_key = 'site'`);
  const missing = await publish(editorCookie);
  check(
    "image missing from the media library → 400 with its location, nothing published",
    missing.status === 400 && missing.data?.code === "missing-media" && missing.data.issues?.[0]?.module === "全站設定" && /永久刪除/.test(missing.data.issues[0].message),
    JSON.stringify(missing.data).slice(0, 300),
  );
  sql(`UPDATE content_drafts SET data = ${q(JSON.stringify(originalDrafts.get("site")))} WHERE module_key = 'site'`);

  console.log("Keep newest 50");
  sql(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 54)
INSERT INTO content_versions (data, summary, published_at, published_by, deploy_status)
SELECT (SELECT data FROM content_versions ORDER BY id DESC LIMIT 1), 'smoke-p3b filler ' || i, ${Date.now() - 100000} + i, NULL, 'skipped-local' FROM n`);
  await editFaq(editorCookie, (d) => (d.faqs[0].question = `${originalQuestion}（P3b-4）`));
  const pruned = await publish(editorCookie, "冒煙測試保留 50 版");
  const [{ n: count }] = sql("SELECT COUNT(*) AS n FROM content_versions");
  const [{ id: newest }] = sql("SELECT MAX(id) AS id FROM content_versions");
  check("only newest 50 kept after publish", pruned.status === 200 && Number(count) === 50 && newest === pruned.data.version?.id, `${count} rows`);
  check("restore pruned version → 404", (await call(`/api/admin/versions/${v1}/restore`, { method: "POST", cookie: editorCookie })).status === 404);

  console.log("Audit log");
  const audits = sql(`SELECT action FROM audit_log WHERE actor_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPER)})) AND at >= ${now}`).map((r) => r.action);
  check("audit has published / version_restored / redeployed", ["published", "version_restored", "redeployed"].every((a) => audits.includes(a)), [...new Set(audits)].join(","));
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ ${error}`);
} finally {
  // ---------- cleanup ----------
  if (originalDrafts) {
    sql(
      [...originalDrafts]
        .map(([key, data]) => `UPDATE content_drafts SET data = ${q(JSON.stringify(data))}, revision = revision + 1, updated_at = ${Date.now()} WHERE module_key = ${q(key)};`)
        .join("\n"),
    );
  }
  sql(`DELETE FROM content_versions WHERE id > ${maxIdBefore};`);
  const remaining = new Set(sql("SELECT id FROM content_versions").map((r) => r.id));
  for (const v of versionsBefore.filter((row) => !remaining.has(row.id))) {
    sql(
      `INSERT INTO content_versions (id, data, summary, published_at, published_by, deploy_status, deploy_id, deploy_started_at) VALUES (${[
        v.id, v.data, v.summary, v.published_at, v.published_by, v.deploy_status, v.deploy_id, v.deploy_started_at,
      ].map(q).join(", ")})`,
    );
  }
  sql(seqBefore === null ? "DELETE FROM sqlite_sequence WHERE name = 'content_versions'" : `UPDATE sqlite_sequence SET seq = ${seqBefore} WHERE name = 'content_versions'`);

  const contentAfter = await getContent();
  check("cleanup: /api/content equals the content before the test", canonicalJson(contentAfter) === canonicalJson(contentBefore));
  if (superCookie) {
    const diff = await call("/api/admin/diff", { cookie: superCookie });
    check("cleanup: drafts equal published", diff.data?.changedCount === 0, JSON.stringify(diff.data?.modules?.map((m) => m.module)));
  }
  sql(`UPDATE admin_users SET status = 'disabled' WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}, ${q(SUPER)});
DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}, ${q(SUPER)}));`);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
