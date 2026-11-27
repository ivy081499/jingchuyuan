#!/usr/bin/env node
// P4a smoke test: M14 form settings, /api/form-config, /api/contact (inquiry record, simulated D1 / mail failure,
// service whitelist, limits from the published content), M15 inquiries API (status flow, notes, CSV, delete,
// permissions) and the closed-inquiry retention purge — against LOCAL `wrangler pages dev` (npm run dev:full),
// which runs with LOCAL_FAKE_MAIL=1 so no mail is ever sent (it is printed in the wrangler terminal).
// Uses only test accounts (*@example.test) and inquiries whose contact value starts with "smoke-p4a" in the LOCAL
// D1 database. A temporary content version (limits lowered) is inserted and removed again.
// Cleanup: test inquiries and their notes / history, the temporary version, this test's audit / login rows are
// deleted; form_settings and system_settings are put back exactly; test accounts are disabled.
// Usage: npm run smoke:p4a (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { hashPassword } from "../server/lib/password.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
if (!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const SUPER = "smoke-p4a-super@example.test";
const SUPPORT = "smoke-p4a-support@example.test";
const EDITOR = "smoke-p4a-editor@example.test";
const TEST_EMAILS = [SUPER, SUPPORT, EDITOR];
const PASSWORD = "smoke-p4a-pass-1234";
const TAG = "smoke-p4a";
const CONTACT = `${TAG}@example.test`;
const MONTH = 31 * 24 * 60 * 60 * 1000;

// ---------- helpers ----------
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
function sql(command) {
  try {
    const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "-c", "wrangler.local.toml", "--json", "--command", command], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
    return JSON.parse(out).flatMap((r) => r.results || []);
  } catch (error) {
    throw new Error(`SQL failed: ${command.slice(0, 120)}… ${String(error.stderr || "").slice(0, 300)}`);
  }
}
const one = (command) => sql(command)[0];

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
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text, headers: res.headers, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
}
async function loginAs(email) {
  const r = await call("/api/admin/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  return r.cookie;
}

/** Submits the public contact form. `faults`: local-only X-Local-Fault values ("db", "mail"). */
async function submit(fields, { faults = [] } = {}) {
  const form = new FormData();
  const values = { "姓名或暱稱": "p4a測試", "想詢問的服務": "還不確定，想先詢問", "偏好的聯絡方式": "Email", "聯絡資料": CONTACT, "想聊的方向": "", ...fields };
  for (const [key, value] of Object.entries(values)) form.append(key, value);
  const res = await fetch(`${BASE}/api/contact`, {
    method: "POST",
    headers: { Origin: BASE, Accept: "application/json", "X-Local-Fault": ["no-rate-limit", ...faults].join(",") },
    body: form,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const countTest = () => Number(one(`SELECT COUNT(*) AS n FROM inquiries WHERE contact_value LIKE '${TAG}%'`).n);
const lastTest = () => one(`SELECT * FROM inquiries WHERE contact_value LIKE '${TAG}%' ORDER BY id DESC LIMIT 1`);

// ---------- setup ----------
console.log(`Smoke P4a against ${BASE}`);
try {
  await fetch(`${BASE}/`);
} catch {
  console.error("Local server not reachable. Start it first: npm run dev:full");
  process.exit(2);
}

const formSettingsBefore = sql("SELECT id, data, updated_at, updated_by FROM form_settings");
const settingsBefore = sql("SELECT key, value FROM system_settings ORDER BY key");
const auditStart = Number(one("SELECT COALESCE(MAX(id), 0) AS n FROM audit_log").n);
let tempVersionId = null;

const { hash, salt } = await hashPassword(PASSWORD);
const started = Date.now();
sql(
  [
    [SUPER, "P4a 超管", "super_admin"],
    [SUPPORT, "P4a 客服", "support"],
    [EDITOR, "P4a 編輯者", "editor"],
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

try {
  const superCookie = await loginAs(SUPER);
  const supportCookie = await loginAs(SUPPORT);
  const editorCookie = await loginAs(EDITOR);

  // ---------- M14 form settings ----------
  console.log("Form settings");
  for (const [who, cookie] of [["editor", editorCookie], ["support", supportCookie]]) {
    check(`${who} cannot read form settings`, (await call("/api/admin/form-settings", { cookie })).status === 403);
    check(`${who} cannot save form settings`, (await call("/api/admin/form-settings", { method: "PUT", cookie, body: {} })).status === 403);
    check(`${who} cannot send test e-mail`, (await call("/api/admin/form-settings/test-email", { method: "POST", cookie })).status === 403);
  }
  let r = await call("/api/admin/form-settings", { method: "PUT", cookie: superCookie, body: { recipients: [], subject: "x", successMessage: "x", failureMessage: "x" } });
  check("no recipients → 400", r.status === 400 && r.data.code === "invalid-settings");
  r = await call("/api/admin/form-settings", { method: "PUT", cookie: superCookie, body: { recipients: ["a@x.test", "b@x.test", "c@x.test", "d@x.test"], subject: "x", successMessage: "x", failureMessage: "x" } });
  check("4 recipients → 400", r.status === 400);
  r = await call("/api/admin/form-settings", { method: "PUT", cookie: superCookie, body: { recipients: ["not-an-email"], subject: "x", successMessage: "x", failureMessage: "x" } });
  check("invalid recipient → 400", r.status === 400 && r.data.issues.some((i) => i.field === "recipients.0"));
  r = await call("/api/admin/form-settings", { method: "PUT", cookie: superCookie, body: { recipients: ["a@x.test"], subject: "", successMessage: "x".repeat(101), failureMessage: "x" } });
  check("empty subject / too long message → 400", r.status === 400 && r.data.issues.length === 2);
  r = await call("/api/admin/form-settings", {
    method: "PUT",
    cookie: superCookie,
    body: { recipients: [`${TAG}-inbox@example.test`, `${TAG}-inbox2@example.test`], subject: `${TAG} 通知主旨`, successMessage: `${TAG} 已收到`, failureMessage: `${TAG} 送出失敗` },
  });
  check("valid settings saved", r.status === 200 && r.data.settings.recipients.length === 2, JSON.stringify(r.data));
  const recipientsAudit = one(`SELECT summary FROM audit_log WHERE id > ${auditStart} AND action = 'form_settings_updated' ORDER BY id DESC LIMIT 1`);
  check("recipient change is audited with the new addresses", Boolean(recipientsAudit?.summary.includes(`→ ${TAG}-inbox@example.test、${TAG}-inbox2@example.test`)), recipientsAudit?.summary);
  r = await call("/api/admin/form-settings/test-email", { method: "POST", cookie: superCookie });
  check("test e-mail logged locally (not sent)", r.status === 200 && r.data.logged === true, JSON.stringify(r.data));

  const config = await call("/api/form-config");
  check("form-config is public", config.status === 200 && config.data.ok);
  check("form-config hides recipients and subject", !config.text.includes("inbox") && !config.text.includes("通知主旨") && !("recipients" in config.data));
  check("form-config shows the visitor messages", config.data.messages.success === `${TAG} 已收到` && config.data.messages.failure === `${TAG} 送出失敗`);
  const limits = config.data.limits;
  check("form-config limits present", limits.name >= 1 && limits.contact >= 1 && limits.message >= 1, JSON.stringify(limits));
  check("form-config service options end with the fixed option", config.data.serviceOptions.includes("還不確定，想先詢問"));

  // ---------- contact form ----------
  console.log("Contact form");
  const before = countTest();
  r = await submit({ "姓名或暱稱": "p4a甲", "想聊的方向": "第一筆 <b>不是 HTML</b>" });
  check("valid submit → success with the configured message", r.status === 200 && r.data.ok && r.data.message === `${TAG} 已收到`, JSON.stringify(r.data));
  let row = lastTest();
  check("inquiry row created (new, email_sent=1)", countTest() === before + 1 && row.status === "new" && row.email_sent === 1 && row.name === "p4a甲");
  check("message stored as plain text", row.message === "第一筆 <b>不是 HTML</b>");
  const firstId = row.id;

  r = await submit({ "姓名或暱稱": "p4a乙" }, { faults: ["db"] });
  check("simulated D1 failure → still success (mail logged)", r.status === 200 && r.data.ok, JSON.stringify(r.data));
  check("simulated D1 failure → no row", countTest() === before + 1);

  r = await submit({ "姓名或暱稱": "p4a丙" }, { faults: ["mail"] });
  row = lastTest();
  check("mail failure but D1 ok → success", r.status === 200 && r.data.ok, JSON.stringify(r.data));
  check("mail failure → row with email_sent=0", row.name === "p4a丙" && row.email_sent === 0);

  r = await submit({ "姓名或暱稱": "p4a丁" }, { faults: ["db", "mail"] });
  check("both failed → 400 with the configured failure message", r.status === 400 && r.data.ok === false && r.data.message === `${TAG} 送出失敗`, JSON.stringify(r.data));

  r = await submit({ "想詢問的服務": "不存在的服務" });
  check("unknown service (e.g. just unpublished) is still accepted", r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
  sql(`DELETE FROM inquiries WHERE id = (SELECT MAX(id) FROM inquiries WHERE contact_value LIKE '${TAG}%')`);
  r = await submit({ "想詢問的服務": "超".repeat(41) });
  check("service over 40 chars → 400", r.status === 400 && r.data.code === "field-too-long", JSON.stringify(r.data));
  r = await submit({ "姓名或暱稱": "" });
  check("missing name → 400", r.status === 400 && r.data.code === "missing-required-field");
  r = await submit({ "姓名或暱稱": "長".repeat(limits.name + 1) });
  check(`name over the limit (${limits.name}) → 400`, r.status === 400 && r.data.code === "field-too-long");
  r = await submit({ "想聊的方向": "長".repeat(limits.message + 1) });
  check(`message over the limit (${limits.message}) → 400`, r.status === 400 && r.data.code === "field-too-long");
  r = await submit({ "姓名或暱稱": "滿".repeat(limits.name), "想詢問的服務": config.data.serviceOptions[0] });
  check("name exactly at the limit with a published service → success", r.status === 200 && r.data.ok);
  check("rejected submits created no rows", countTest() === before + 3);

  // Limits follow the published content: insert a temporary version with lower limits.
  const published = (await call("/api/content")).data.data;
  const lowered = structuredClone(published);
  lowered.contactForm.name.maxLength = 5;
  lowered.contactForm.message.required = true;
  const hidden = lowered.services.find((s) => s.published && s.showInForm && !s.archived);
  hidden.showInForm = false;
  sql(`INSERT INTO content_versions (data, summary, published_at, published_by, deploy_status) VALUES (${q(JSON.stringify(lowered))}, '${TAG} temporary', ${Date.now()}, NULL, 'success')`);
  tempVersionId = Number(one(`SELECT MAX(id) AS id FROM content_versions WHERE summary = '${TAG} temporary'`).id);
  const lowConfig = (await call("/api/form-config")).data;
  check("form-config follows the published limits", lowConfig.limits.name === 5 && lowConfig.messageRequired === true);
  check("hidden service left out of form-config", !lowConfig.serviceOptions.includes(hidden.name));
  r = await submit({ "姓名或暱稱": "六個字六個字", "想聊的方向": "有內容" });
  check("name over the published limit (5) → 400", r.status === 400 && r.data.code === "field-too-long");
  r = await submit({ "姓名或暱稱": "五個字五個" });
  check("message required by published content → 400 when empty", r.status === 400 && r.data.code === "missing-required-field");
  r = await submit({ "姓名或暱稱": "p4a戊", "想詢問的服務": hidden.name, "想聊的方向": "有內容" });
  check("service hidden from the form is still accepted (old page may be open)", r.status === 200 && r.data.ok === true);
  // Remove that accepted row so the list / CSV / export counts below stay as designed.
  sql(`DELETE FROM inquiries WHERE id = (SELECT MAX(id) FROM inquiries WHERE contact_value LIKE '${TAG}%')`);
  r = await submit({ "姓名或暱稱": "p4a戊", "想聊的方向": "有內容" });
  check("valid under the lowered rules → success", r.status === 200 && r.data.ok);
  sql(`DELETE FROM content_versions WHERE id = ${tempVersionId}`);
  tempVersionId = null;
  check("temporary version removed", (await call("/api/form-config")).data.limits.name === limits.name);

  // ---------- M15 inquiries ----------
  console.log("Inquiries");
  check("editor cannot list inquiries", (await call("/api/admin/inquiries", { cookie: editorCookie })).status === 403);
  check("editor cannot read the badge count", (await call("/api/admin/inquiries/unread", { cookie: editorCookie })).status === 403);
  r = await call(`/api/admin/inquiries?q=${encodeURIComponent(TAG)}`, { cookie: supportCookie });
  check("support lists inquiries by keyword", r.status === 200 && r.data.total === 4 && r.data.items.length === 4, JSON.stringify(r.data).slice(0, 200));
  check("list has 20 per page", r.data.pageSize === 20);
  check("list hides contact details and message", !("contactValue" in r.data.items[0]) && !("message" in r.data.items[0]));
  r = await call(`/api/admin/inquiries?q=${encodeURIComponent(TAG)}&status=new&service=${encodeURIComponent("還不確定，想先詢問")}`, { cookie: supportCookie });
  check("filter by status + service", r.status === 200 && r.data.total === 3, String(r.data?.total));
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  r = await call(`/api/admin/inquiries?q=${encodeURIComponent(TAG)}&from=${today}&to=${today}`, { cookie: supportCookie });
  check("filter by date range (today)", r.data.total === 4);
  r = await call(`/api/admin/inquiries?q=${encodeURIComponent(TAG)}&from=2000-01-01&to=2000-01-02`, { cookie: supportCookie });
  check("filter by date range (no match)", r.data.total === 0);
  r = await call(`/api/admin/inquiries?q=${encodeURIComponent(`${TAG}%`)}`, { cookie: supportCookie });
  check("keyword % is literal, not a wildcard", r.status === 200 && r.data.total === 0, String(r.data?.total));
  check("bad filter → 400", (await call("/api/admin/inquiries?status=bogus", { cookie: supportCookie })).status === 400);
  const unread = (await call("/api/admin/inquiries/unread", { cookie: supportCookie })).data.unhandled;
  check("badge counts new inquiries", unread >= 4);

  r = await call(`/api/admin/inquiries/${firstId}`, { cookie: supportCookie });
  check("support reads detail with full content", r.status === 200 && r.data.inquiry.contactValue === CONTACT && r.data.inquiry.message.includes("<b>"));
  for (const [from, to] of [
    ["new", "contacted"],
    ["contacted", "booked"],
  ]) {
    r = await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: supportCookie, body: { status: to, from } });
    check(`support: ${from} → ${to}`, r.status === 200 && r.data.inquiry.status === to && r.data.inquiry.closedAt === null);
  }
  r = await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: supportCookie, body: { status: "contacted", from: "booked" } });
  check("correction booked → contacted allowed", r.status === 200 && r.data.inquiry.status === "contacted");
  r = await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: supportCookie, body: { status: "booked", from: "contacted" } });
  check("contacted → booked again", r.status === 200 && r.data.inquiry.status === "booked");
  const statusAudit = one(`SELECT summary FROM audit_log WHERE id > ${auditStart} AND action = 'inquiry_status_changed' AND target = 'inquiry:${firstId}' ORDER BY id DESC LIMIT 1`);
  check("status change is audited without personal data", statusAudit?.summary === `詢問 #${firstId} 狀態：已聯絡 → 已預約`, statusAudit?.summary);
  r = await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: supportCookie, body: { status: "closed", from: "new" } });
  check("stale status → 409", r.status === 409);
  r = await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: supportCookie, body: { status: "closed", from: "booked" } });
  check("booked → closed sets closed_at", r.status === 200 && r.data.inquiry.status === "closed" && r.data.inquiry.closedAt > 0);
  r = await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: supportCookie, body: { status: "new", from: "closed" } });
  check("back to new refused", r.status === 400);
  check("editor cannot change status", (await call(`/api/admin/inquiries/${firstId}`, { method: "PATCH", cookie: editorCookie, body: { status: "contacted" } })).status === 403);

  r = await call(`/api/admin/inquiries/${firstId}/notes`, { method: "POST", cookie: supportCookie, body: { body: "已用 Email 回覆" } });
  check("support adds a note", r.status === 200 && r.data.note.author.name === "P4a 客服");
  r = await call(`/api/admin/inquiries/${firstId}/notes`, { method: "POST", cookie: superCookie, body: { body: "第二則\n換行" } });
  check("super admin adds a note", r.status === 200);
  check("empty note → 400", (await call(`/api/admin/inquiries/${firstId}/notes`, { method: "POST", cookie: superCookie, body: { body: "  " } })).status === 400);
  check("note over 1000 → 400", (await call(`/api/admin/inquiries/${firstId}/notes`, { method: "POST", cookie: superCookie, body: { body: "x".repeat(1001) } })).status === 400);
  check("editor cannot add notes", (await call(`/api/admin/inquiries/${firstId}/notes`, { method: "POST", cookie: editorCookie, body: { body: "x" } })).status === 403);
  r = await call(`/api/admin/inquiries/${firstId}`, { cookie: supportCookie });
  check("detail has 2 notes with author + time", r.data.notes.length === 2 && r.data.notes.every((n) => n.author && n.createdAt) && r.data.notes[1].body === "第二則\n換行");
  check("detail has 5 status events in order", r.data.events.map((e) => e.to).join(",") === "contacted,booked,contacted,booked,closed" && r.data.events[0].actor.name === "P4a 客服");
  check("note is audited without its text", one(`SELECT summary FROM audit_log WHERE id > ${auditStart} AND action = 'inquiry_note_added' AND target = 'inquiry:${firstId}' LIMIT 1`)?.summary === `詢問 #${firstId} 新增內部備註`);

  // ---------- export / delete permissions ----------
  console.log("Export and delete");
  check("support cannot export", (await call(`/api/admin/inquiries/export.csv?q=${TAG}`, { cookie: supportCookie })).status === 403);
  check("support cannot delete", (await call(`/api/admin/inquiries/${firstId}`, { method: "DELETE", cookie: supportCookie })).status === 403);
  check("editor cannot export", (await call(`/api/admin/inquiries/export.csv`, { cookie: editorCookie })).status === 403);
  const csvRes = await fetch(`${BASE}/api/admin/inquiries/export.csv?q=${encodeURIComponent(TAG)}&status=new`, { headers: { Cookie: superCookie } });
  const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
  const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csvBytes);
  check("CSV is text/csv", csvRes.status === 200 && (csvRes.headers.get("content-type") || "").startsWith("text/csv"));
  check("CSV starts with UTF-8 BOM", csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf);
  const lines = csv.slice(1).trim().split("\r\n");
  check("CSV header + 3 rows for the filter (status=new)", lines.length === 4 && lines[0].startsWith("編號,時間,稱呼"), `${lines.length} lines`);
  check("CSV rows are the filtered inquiries", lines.slice(1).every((l) => l.includes(CONTACT) && l.includes("新詢問")) && !csv.includes("p4a甲"));
  const exportAudit = one(`SELECT summary FROM audit_log WHERE id > ${auditStart} AND action = 'inquiries_exported' AND actor_id = ${ids[SUPER]} ORDER BY id DESC LIMIT 1`);
  check("export is audited with the count", Boolean(exportAudit?.summary.includes("3 筆")), exportAudit?.summary);
  const formulaRow = await submit({ "姓名或暱稱": "=1+1" });
  const formulaCsv = await (await fetch(`${BASE}/api/admin/inquiries/export.csv?q=${encodeURIComponent(TAG)}`, { headers: { Cookie: superCookie } })).text();
  check("CSV neutralizes formula-like cells", formulaRow.status === 200 && formulaCsv.includes(",'=1+1,") && !formulaCsv.includes(",=1+1,"));

  r = await call(`/api/admin/inquiries/${firstId}`, { method: "DELETE", cookie: superCookie });
  check("super admin deletes an inquiry", r.status === 200);
  check("deleted with notes and history", Number(one(`SELECT (SELECT COUNT(*) FROM inquiries WHERE id = ${firstId}) + (SELECT COUNT(*) FROM inquiry_notes WHERE inquiry_id = ${firstId}) + (SELECT COUNT(*) FROM inquiry_events WHERE inquiry_id = ${firstId}) AS n`).n) === 0);
  check("delete is audited without personal data", Boolean(one(`SELECT summary FROM audit_log WHERE id > ${auditStart} AND action = 'inquiry_deleted' AND target = 'inquiry:${firstId}'`)?.summary.match(/^刪除詢問 #\d+/)));
  check("deleted → 404", (await call(`/api/admin/inquiries/${firstId}`, { cookie: superCookie })).status === 404);

  // ---------- retention ----------
  console.log("Retention");
  const months = Number(one("SELECT value FROM system_settings WHERE key = 'retention_inquiry_months'")?.value) || 12;
  const now = Date.now();
  sql(`INSERT INTO inquiries (created_at, name, service, contact_method, contact_value, message, status, email_sent, closed_at) VALUES
    (${now - (months + 2) * MONTH}, 'p4a舊結案', 'x', 'Email', '${TAG}-old@example.test', '', 'closed', 1, ${now - (months + 1) * MONTH}),
    (${now - (months + 2) * MONTH}, 'p4a舊無後續', 'x', 'Email', '${TAG}-old@example.test', '', 'no_follow_up', 1, ${now - (months + 1) * MONTH}),
    (${now - (months + 2) * MONTH}, 'p4a近結案', 'x', 'Email', '${TAG}-recent@example.test', '', 'closed', 1, ${now - MONTH}),
    (${now - (months + 2) * MONTH}, 'p4a舊未結', 'x', 'Email', '${TAG}-open@example.test', '', 'contacted', 1, NULL)`);
  r = await call("/api/admin/system/maintenance", { method: "POST", cookie: superCookie });
  check("maintenance ran", r.status === 200 && r.data.counts.inquiries >= 2, JSON.stringify(r.data?.counts));
  const left = sql(`SELECT name FROM inquiries WHERE contact_value IN ('${TAG}-old@example.test', '${TAG}-recent@example.test', '${TAG}-open@example.test') ORDER BY name`).map((x) => x.name);
  check(`closed inquiries older than ${months} months purged; recent / open kept`, left.join(",") === ["p4a舊未結", "p4a近結案"].sort().join(","), left.join(","));
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ ${error}`);
} finally {
  // ---------- cleanup ----------
  const testIds = Object.values(ids).join(", ") || "NULL";
  sql(`${tempVersionId ? `DELETE FROM content_versions WHERE id = ${tempVersionId};` : ""}
DELETE FROM content_versions WHERE summary = '${TAG} temporary';
DELETE FROM inquiry_notes WHERE inquiry_id IN (SELECT id FROM inquiries WHERE contact_value LIKE '${TAG}%');
DELETE FROM inquiry_events WHERE inquiry_id IN (SELECT id FROM inquiries WHERE contact_value LIKE '${TAG}%');
DELETE FROM inquiries WHERE contact_value LIKE '${TAG}%';
DELETE FROM form_settings;
${formSettingsBefore.map((r) => `INSERT INTO form_settings (id, data, updated_at, updated_by) VALUES (${r.id}, ${q(r.data)}, ${r.updated_at}, ${q(r.updated_by)});`).join("\n")}
DELETE FROM audit_log WHERE id > ${auditStart} AND (actor_id IN (${testIds}) OR target IN (${TEST_EMAILS.map(q).join(", ")}));
DELETE FROM login_attempts WHERE email IN (${TEST_EMAILS.map(q).join(", ")});
DELETE FROM system_settings;
${settingsBefore.map((r) => `INSERT INTO system_settings (key, value) VALUES (${q(r.key)}, ${q(r.value)});`).join("\n")}
UPDATE admin_users SET status = 'disabled' WHERE email IN (${TEST_EMAILS.map(q).join(", ")});
DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${TEST_EMAILS.map(q).join(", ")}));`);
  check("cleanup: no test inquiries left", countTest() === 0);
  check("cleanup: form settings restored", JSON.stringify(sql("SELECT id, data, updated_at, updated_by FROM form_settings")) === JSON.stringify(formSettingsBefore));
  check("cleanup: system settings restored", JSON.stringify(sql("SELECT key, value FROM system_settings ORDER BY key")) === JSON.stringify(settingsBefore));
  check("cleanup: temporary version removed", Number(one(`SELECT COUNT(*) AS n FROM content_versions WHERE summary = '${TAG} temporary'`).n) === 0);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
