#!/usr/bin/env node
// P3c smoke test: daily maintenance (guard + retention), M17 audit API, M18 system API (settings, export / import),
// M04 dashboard, permissions — against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) and rows tagged "smoke-p3c" in the LOCAL D1 database.
// Cleanup: seeded rows and the audit entries this test caused are deleted, system_settings is put back exactly,
// drafts are saved back to their original content, test accounts are disabled.
// Precondition: no maintenance run is in progress. Usage: npm run smoke:p3c (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../server/lib/password.js";
import { CONTENT_MODULES } from "../src/lib/content/modules.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
if (!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p3c-editor@example.test";
const SUPPORT = "smoke-p3c-support@example.test";
const SUPER = "smoke-p3c-super@example.test";
const SEED_EMAIL = "smoke-p3c-seed@example.test";
const TEST_EMAILS = [EDITOR, SUPPORT, SUPER];
const PASSWORD = "smoke-p3c-pass-1234";
const DAY = 24 * 60 * 60 * 1000;

// ---------- helpers ----------
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
function sql(command) {
  const dir = command.length > 20000 ? mkdtempSync(join(tmpdir(), "smoke-p3c-")) : null;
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
const one = (command) => sql(command)[0];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function call(path, { method = "GET", body, cookie, rawBody } = {}) {
  const headers = {};
  if (body !== undefined || rawBody !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (method !== "GET") headers.Origin = BASE;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: "manual" });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, headers: res.headers, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
}
async function loginAs(email) {
  const r = await call("/api/admin/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  return r.cookie;
}
const getDraft = async (cookie, key) => (await call(`/api/admin/drafts/${key}`, { cookie })).data.draft;
const lastRun = () => one("SELECT value FROM system_settings WHERE key = 'maintenance_last_run'")?.value ?? null;
const setLastRun = (ms) =>
  sql(`INSERT INTO system_settings (key, value) VALUES ('maintenance_last_run', ${q(String(ms))}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
const taipeiDate = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
const monthsAgo = (ms, months) => {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.getTime();
};

// ---------- setup ----------
console.log(`Smoke P3c against ${BASE}`);
try {
  await fetch(`${BASE}/`);
} catch {
  console.error("Local server not reachable. Start it first: npm run dev:full");
  process.exit(2);
}

const settingsBefore = sql("SELECT key, value FROM system_settings ORDER BY key");
const auditStart = Number(one("SELECT COALESCE(MAX(id), 0) AS n FROM audit_log").n);
const started = Date.now();
// No automatic run while seeding: mark today's run as done.
setLastRun(started);
sql("DELETE FROM system_settings WHERE key IN ('retention_inquiry_months', 'retention_audit_days')");

const { hash, salt } = await hashPassword(PASSWORD);
sql(
  [
    [EDITOR, "P3c 編輯者", "editor"],
    [SUPPORT, "P3c 客服", "support"],
    [SUPER, "P3c 超管", "super_admin"],
  ]
    .map(
      ([email, name, role]) => `DELETE FROM login_attempts WHERE email = ${q(email)};
INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
VALUES (${q(email)}, ${q(name)}, ${q(role)}, ${q(hash)}, ${q(salt)}, 0, 'active', 0, ${started})
ON CONFLICT(email) DO UPDATE SET role=excluded.role, name=excluded.name, password_hash=excluded.password_hash,
  password_salt=excluded.password_salt, must_change_password=0, status='active', failed_count=0, locked_until=NULL;`,
    )
    .join("\n"),
);
const ids = Object.fromEntries(sql(`SELECT email, id FROM admin_users WHERE email IN (${TEST_EMAILS.map(q).join(", ")})`).map((r) => [r.email, r.id]));

let superCookie;
let originalDrafts = null;
try {
  const editorCookie = await loginAs(EDITOR);
  const supportCookie = await loginAs(SUPPORT);
  superCookie = await loginAs(SUPER);
  originalDrafts = new Map();
  for (const mod of CONTENT_MODULES) originalDrafts.set(mod.key, (await getDraft(superCookie, mod.key)).data);

  // ---------- permissions ----------
  console.log("Permissions");
  for (const [who, cookie] of [
    ["editor", editorCookie],
    ["support", supportCookie],
  ]) {
    check(`${who} audit → 403`, (await call("/api/admin/audit", { cookie })).status === 403);
    check(`${who} system → 403`, (await call("/api/admin/system", { cookie })).status === 403);
    check(`${who} export → 403`, (await call("/api/admin/system/export", { cookie })).status === 403);
    check(`${who} import → 403`, (await call("/api/admin/system/import", { method: "POST", cookie, body: { mode: "preview", file: {} } })).status === 403);
    check(`${who} settings → 403`, (await call("/api/admin/system/settings", { method: "PUT", cookie, body: { inquiryMonths: 12, auditDays: 365 } })).status === 403);
    check(`${who} maintenance → 403`, (await call("/api/admin/system/maintenance", { method: "POST", cookie, body: {} })).status === 403);
  }
  check("no login audit → 401", (await call("/api/admin/audit")).status === 401);

  // ---------- dashboard ----------
  console.log("Dashboard");
  const dashEditor = await call("/api/admin/dashboard", { cookie: editorCookie });
  check("editor dashboard → publish info, no inquiries", dashEditor.status === 200 && dashEditor.data?.publish && !dashEditor.data?.inquiries, JSON.stringify(dashEditor.data).slice(0, 200));
  const dashSupport = await call("/api/admin/dashboard", { cookie: supportCookie });
  check("support dashboard → inquiries, no publish info", dashSupport.status === 200 && dashSupport.data?.inquiries && !dashSupport.data?.publish, JSON.stringify(dashSupport.data).slice(0, 200));
  const dashSuper = await call("/api/admin/dashboard", { cookie: superCookie });
  check("super dashboard → both", dashSuper.status === 200 && dashSuper.data?.publish && dashSuper.data?.inquiries && typeof dashSuper.data?.inquiries?.unhandled === "number");

  // ---------- maintenance ----------
  console.log("Maintenance");
  const now = Date.now();
  sql(`INSERT INTO audit_log (at, actor_id, action, target, summary, ip) VALUES
  (${now - 400 * DAY}, NULL, 'smoke_p3c_old', 'smoke-p3c', 'old', NULL),
  (${now - 300 * DAY}, NULL, 'smoke_p3c_recent', 'smoke-p3c', 'recent', NULL);
INSERT INTO login_attempts (email, ip, at, success) VALUES (${q(SEED_EMAIL)}, 'smoke-p3c-old', ${now - 40 * DAY}, 0), (${q(SEED_EMAIL)}, 'smoke-p3c-recent', ${now - 5 * DAY}, 0);
INSERT INTO admin_sessions (user_id, token_hash, remember, created_at, expires_at, last_seen_at) VALUES
  (${ids[SUPPORT]}, 'smoke-p3c-expired', 0, ${now - 2 * DAY}, ${now - 1000}, ${now - 2 * DAY}),
  (${ids[SUPPORT]}, 'smoke-p3c-valid', 0, ${now}, ${now + 3600000}, ${now});
INSERT INTO password_resets (user_id, token_hash, created_at, expires_at, used_at) VALUES
  (${ids[SUPPORT]}, 'smoke-p3c-used', ${now}, ${now + 1800000}, ${now}),
  (${ids[SUPPORT]}, 'smoke-p3c-expired', ${now - DAY}, ${now - DAY + 1800000}, NULL),
  (${ids[SUPPORT]}, 'smoke-p3c-valid', ${now}, ${now + 1800000}, NULL);
INSERT INTO inquiries (created_at, name, service, contact_method, contact_value, message, status, closed_at) VALUES
  (${monthsAgo(now, 14)}, 'smoke-p3c-old-closed', 'x', 'email', 'x@example.test', '', 'closed', ${monthsAgo(now, 13)}),
  (${monthsAgo(now, 14)}, 'smoke-p3c-old-nofollow', 'x', 'email', 'x@example.test', '', 'no_follow_up', ${monthsAgo(now, 12) - DAY}),
  (${monthsAgo(now, 12)}, 'smoke-p3c-recent-closed', 'x', 'email', 'x@example.test', '', 'closed', ${monthsAgo(now, 11)}),
  (${monthsAgo(now, 30)}, 'smoke-p3c-open', 'x', 'email', 'x@example.test', '', 'new', NULL);
INSERT INTO inquiry_notes (inquiry_id, author_id, body, created_at) SELECT id, NULL, 'smoke-p3c-note', ${now} FROM inquiries WHERE name = 'smoke-p3c-old-closed';
INSERT INTO media (r2_key, filename, alt, bytes, created_at, trashed_at) VALUES
  ('smoke-p3c-old.webp', 'smoke-p3c-old.webp', 'x', 10, ${now - 40 * DAY}, ${now - 31 * DAY}),
  ('smoke-p3c-new.webp', 'smoke-p3c-new.webp', 'x', 10, ${now - 40 * DAY}, ${now - 5 * DAY});`);
  const seeded = () =>
    one(`SELECT
  (SELECT group_concat(action) FROM (SELECT action FROM audit_log WHERE target = 'smoke-p3c' ORDER BY action)) AS audit,
  (SELECT group_concat(ip) FROM (SELECT ip FROM login_attempts WHERE email = ${q(SEED_EMAIL)} ORDER BY ip)) AS attempts,
  (SELECT group_concat(token_hash) FROM (SELECT token_hash FROM admin_sessions WHERE token_hash LIKE 'smoke-p3c-%' ORDER BY token_hash)) AS sessions,
  (SELECT group_concat(token_hash) FROM (SELECT token_hash FROM password_resets WHERE token_hash LIKE 'smoke-p3c-%' ORDER BY token_hash)) AS resets,
  (SELECT group_concat(name) FROM (SELECT name FROM inquiries WHERE name LIKE 'smoke-p3c-%' ORDER BY name)) AS inquiries,
  (SELECT COUNT(*) FROM inquiry_notes WHERE body = 'smoke-p3c-note') AS notes,
  (SELECT group_concat(r2_key) FROM (SELECT r2_key FROM media WHERE r2_key LIKE 'smoke-p3c-%' ORDER BY r2_key)) AS media`);
  const all = seeded();
  const runsSince = (id) => Number(one(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'maintenance_run' AND id > ${id}`).n);

  // Last run 23 hours ago → not due.
  const notDue = now - 23 * 3600 * 1000;
  setLastRun(notDue);
  const beforeNotDue = Number(one("SELECT COALESCE(MAX(id), 0) AS n FROM audit_log").n);
  await call("/api/admin/me", { cookie: superCookie });
  await wait(1500);
  check("last run 23h ago → nothing runs", lastRun() === String(notDue) && runsSince(beforeNotDue) === 0 && canonicalJson(seeded()) === canonicalJson(all));

  // Last run 25 hours ago → exactly one run, even with 6 requests at once.
  setLastRun(now - 25 * 3600 * 1000);
  const beforeDue = Number(one("SELECT COALESCE(MAX(id), 0) AS n FROM audit_log").n);
  await Promise.all(Array.from({ length: 6 }, () => call("/api/admin/me", { cookie: superCookie })));
  for (let i = 0; i < 20 && runsSince(beforeDue) === 0; i++) await wait(500);
  await wait(1500);
  check("last run 25h ago → exactly one run under concurrent requests", runsSince(beforeDue) === 1, `${runsSince(beforeDue)} runs`);
  check("last run updated to now", Number(lastRun()) >= now);
  const after = seeded();
  check("old audit purged, recent kept", after.audit === "smoke_p3c_recent", after.audit);
  check("old login attempt purged, recent kept", after.attempts === "smoke-p3c-recent", after.attempts);
  check("expired session purged, valid kept", after.sessions === "smoke-p3c-valid", after.sessions);
  check("used + expired resets purged, valid kept", after.resets === "smoke-p3c-valid", after.resets);
  check("inquiries closed >12 months purged (with notes), others kept", after.inquiries === "smoke-p3c-open,smoke-p3c-recent-closed" && Number(after.notes) === 0, `${after.inquiries} notes=${after.notes}`);
  check("media trashed >30 days purged, newer kept", after.media === "smoke-p3c-new.webp", after.media);
  const runEntry = one(`SELECT actor_id, summary FROM audit_log WHERE action = 'maintenance_run' AND id > ${beforeDue}`);
  check("run audit entry has counts", runEntry && runEntry.actor_id === null && /操作紀錄 \d+ 筆/.test(runEntry.summary), runEntry?.summary);

  // No admin traffic: a build read of /api/content also starts the due run (Pages has no cron).
  setLastRun(now - 25 * 3600 * 1000);
  const beforePublic = Number(one("SELECT COALESCE(MAX(id), 0) AS n FROM audit_log").n);
  await fetch(`${BASE}/api/content`);
  for (let i = 0; i < 20 && runsSince(beforePublic) === 0; i++) await wait(500);
  check("public /api/content read starts the due daily run", runsSince(beforePublic) === 1, `${runsSince(beforePublic)} runs`);

  // Manual run by super admin.
  const manual = await call("/api/admin/system/maintenance", { method: "POST", cookie: superCookie, body: {} });
  check("manual maintenance → 200 with counts", manual.status === 200 && typeof manual.data.counts?.auditLog === "number");

  // ---------- audit API ----------
  console.log("Audit log");
  const byAction = await call("/api/admin/audit?action=maintenance_run", { cookie: superCookie });
  check("filter by action", byAction.status === 200 && byAction.data.entries.length > 0 && byAction.data.entries.every((e) => e.action === "maintenance_run" && e.actionLabel === "系統維護"));
  const byActor = await call(`/api/admin/audit?actor=${ids[SUPER]}`, { cookie: superCookie });
  check("filter by actor", byActor.status === 200 && byActor.data.entries.length > 0 && byActor.data.entries.every((e) => e.actor?.id === ids[SUPER]));
  const day = taipeiDate(now - 300 * DAY);
  const inRange = await call(`/api/admin/audit?action=smoke_p3c_recent&from=${day}&to=${day}`, { cookie: superCookie });
  const outRange = await call(`/api/admin/audit?action=smoke_p3c_recent&from=${taipeiDate(now)}`, { cookie: superCookie });
  check("filter by date range", inRange.data?.total === 1 && outRange.data?.total === 0, `${inRange.data?.total}/${outRange.data?.total}`);
  check("bad date → 400", (await call("/api/admin/audit?from=2026-13", { cookie: superCookie })).status === 400);
  const paged = await call("/api/admin/audit?page=2", { cookie: superCookie });
  check("pagination", paged.status === 200 && paged.data.page === 2 && paged.data.pageSize === 50);

  // ---------- retention settings ----------
  console.log("System settings");
  for (const body of [{ inquiryMonths: 0, auditDays: 365 }, { inquiryMonths: 61, auditDays: 365 }, { inquiryMonths: 12, auditDays: 29 }, { inquiryMonths: 12, auditDays: 1096 }, { inquiryMonths: 1.5, auditDays: 365 }]) {
    check(`invalid ${JSON.stringify(body)} → 400`, (await call("/api/admin/system/settings", { method: "PUT", cookie: superCookie, body })).status === 400);
  }
  const saved = await call("/api/admin/system/settings", { method: "PUT", cookie: superCookie, body: { inquiryMonths: 24, auditDays: 400 } });
  const info = await call("/api/admin/system", { cookie: superCookie });
  check(
    "valid settings saved and shown",
    saved.status === 200 && info.data?.retention?.inquiryMonths === 24 && info.data?.retention?.auditDays === 400,
    JSON.stringify(info.data?.retention),
  );
  check("system info has counts and media usage", info.data?.tables?.length > 0 && typeof info.data?.media?.bytes === "number" && "live" in info.data);

  // ---------- export / import ----------
  console.log("Export / import");
  const contentBefore = await (await fetch(`${BASE}/api/content`)).json();
  const exported = await call("/api/admin/system/export", { cookie: superCookie });
  check("export → JSON download", exported.status === 200 && /attachment/.test(exported.headers.get("content-disposition") || "") && exported.data?.drafts?.content?.site);
  const file = exported.data;
  const preview = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "preview", file } });
  check("round trip: export → import preview has no diff", preview.status === 200 && preview.data.changedCount === 0, JSON.stringify(preview.data).slice(0, 300));

  const changed = structuredClone(file);
  const originalQuestion = changed.drafts.content.faqs[0].question;
  changed.drafts.content.faqs[0].question = `${originalQuestion}（P3c 匯入）`;
  const preview2 = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "preview", file: changed } });
  check("changed file → preview lists the faq change", preview2.status === 200 && preview2.data.changedCount === 1 && preview2.data.modules[0].module === "faqs");
  const applied = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "apply", file: changed, revisions: preview2.data.revisions } });
  const faqAfter = await getDraft(superCookie, "faqs");
  check("apply → faq draft changed", applied.status === 200 && faqAfter.data.faqs[0].question.endsWith("（P3c 匯入）"), JSON.stringify(applied.data).slice(0, 200));
  check("apply never publishes", canonicalJson(await (await fetch(`${BASE}/api/content`)).json()) === canonicalJson(contentBefore));

  // Conflict: someone saves a draft between preview and apply.
  const preview3 = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "preview", file } });
  const faqData = structuredClone(faqAfter.data);
  faqData.faqs[0].question = `${originalQuestion}（P3c 他人）`;
  const otherSave = await call("/api/admin/drafts/faqs", { method: "PUT", cookie: editorCookie, body: { revision: faqAfter.revision, data: faqData } });
  const conflict = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "apply", file, revisions: preview3.data.revisions } });
  check("apply after someone saved → 409, nothing changed", otherSave.status === 200 && conflict.status === 409 && (await getDraft(superCookie, "faqs")).data.faqs[0].question.endsWith("（P3c 他人）"));
  const preview4 = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "preview", file } });
  const restoredApply = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "apply", file, revisions: preview4.data.revisions } });
  const back = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "preview", file } });
  check("re-import original → drafts back, no diff", restoredApply.status === 200 && back.data?.changedCount === 0);
  check("apply without revisions → 400", (await call("/api/admin/system/import", { method: "POST", cookie: superCookie, body: { mode: "apply", file } })).status === 400);

  // Invalid imports.
  const bad1 = structuredClone(file);
  bad1.drafts.content.site = 123;
  const bad2 = structuredClone(file);
  bad2.drafts.content.unexpected = true;
  for (const [name, req] of [
    ["schema violation", { body: { mode: "preview", file: bad1 } }],
    ["unknown field", { body: { mode: "preview", file: bad2 } }],
    ["not an export file", { body: { mode: "preview", file: { hello: 1 } } }],
    ["broken JSON", { rawBody: "{not json" }],
    ["bad mode", { body: { mode: "publish", file } }],
  ]) {
    const r = await call("/api/admin/system/import", { method: "POST", cookie: superCookie, ...req });
    check(`invalid import (${name}) → 400`, r.status === 400, `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  }

  const audits = sql(`SELECT DISTINCT action FROM audit_log WHERE actor_id = ${ids[SUPER]} AND id > ${auditStart}`).map((r) => r.action);
  check("audit has export / import / settings / manual maintenance", ["content_exported", "content_imported", "system_settings_updated", "maintenance_run"].every((a) => audits.includes(a)), audits.join(","));
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ ${error}`);
} finally {
  // ---------- cleanup ----------
  if (originalDrafts) {
    const current = new Map();
    for (const mod of CONTENT_MODULES) current.set(mod.key, (await getDraft(superCookie, mod.key)).data);
    const changedKeys = [...originalDrafts].filter(([key, data]) => canonicalJson(current.get(key)) !== canonicalJson(data));
    if (changedKeys.length) {
      sql(changedKeys.map(([key, data]) => `UPDATE content_drafts SET data = ${q(JSON.stringify(data))}, revision = revision + 1, updated_at = ${Date.now()} WHERE module_key = ${q(key)};`).join("\n"));
    }
    const left = [];
    for (const mod of CONTENT_MODULES) if (canonicalJson((await getDraft(superCookie, mod.key)).data) !== canonicalJson(originalDrafts.get(mod.key))) left.push(mod.key);
    check("cleanup: drafts restored", left.length === 0, left.join(","));
  }
  sql(`DELETE FROM audit_log WHERE target = 'smoke-p3c';
DELETE FROM audit_log WHERE id > ${auditStart} AND (actor_id IN (${Object.values(ids).join(", ") || "NULL"}) OR (actor_id IS NULL AND action IN ('maintenance_run', 'media_purged')) OR target IN (${TEST_EMAILS.map(q).join(", ")}));
DELETE FROM login_attempts WHERE email IN (${[SEED_EMAIL, ...TEST_EMAILS].map(q).join(", ")});
DELETE FROM admin_sessions WHERE token_hash LIKE 'smoke-p3c-%';
DELETE FROM password_resets WHERE token_hash LIKE 'smoke-p3c-%';
DELETE FROM inquiry_notes WHERE body = 'smoke-p3c-note';
DELETE FROM inquiries WHERE name LIKE 'smoke-p3c-%';
DELETE FROM media WHERE r2_key LIKE 'smoke-p3c-%';
DELETE FROM system_settings;
${settingsBefore.map((r) => `INSERT INTO system_settings (key, value) VALUES (${q(r.key)}, ${q(r.value)});`).join("\n")}
UPDATE admin_users SET status = 'disabled' WHERE email IN (${TEST_EMAILS.map(q).join(", ")});
DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${TEST_EMAILS.map(q).join(", ")}));`);
  const leftover = one(`SELECT (SELECT COUNT(*) FROM inquiries WHERE name LIKE 'smoke-p3c-%') + (SELECT COUNT(*) FROM media WHERE r2_key LIKE 'smoke-p3c-%') + (SELECT COUNT(*) FROM audit_log WHERE target = 'smoke-p3c') AS n`);
  check("cleanup: no seeded rows left", Number(leftover.n) === 0);
  check("cleanup: system settings restored", canonicalJson(sql("SELECT key, value FROM system_settings ORDER BY key")) === canonicalJson(settingsBefore));
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
