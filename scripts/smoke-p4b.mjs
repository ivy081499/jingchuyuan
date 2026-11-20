#!/usr/bin/env node
// P4b smoke test: M02 account management and the M03 permission audit — against LOCAL `wrangler pages dev`
// (npm run dev:full). No mail is ever sent (no RESEND_API_KEY locally; mail is printed in the wrangler terminal).
//
// A. Permission audit (table driven): every /api/admin/* endpoint file and exported method is discovered from
//    functions/api/admin; the test FAILS if any endpoint / method is missing from PROBES below (or if PROBES lists
//    one that no longer exists). Expected status per role is derived from src/lib/admin/permissions.js:
//    anonymous → 401; role without the permission → 403; role with it → passes the gate (not 401/403/5xx).
//    Probes for allowed roles are chosen to be harmless (bad body / nonexistent id) wherever possible.
// B. Account rules: create (temporary password / invite), duplicate e-mail, edit, self-disable / self-demote 400,
//    disable revokes sessions, re-enable, reset mail, invite link single-use with 24h expiry, last active super
//    admin protection (deterministic handler test on an in-memory SQLite copy of the schema + a live race when the
//    local database has no other active super admin), audit rows.
// Uses only accounts *@example.test in the LOCAL D1 database. Cleanup: test accounts disabled (never deleted),
// their sessions / password links / login attempts and this test's audit rows removed, the latest version's
// deploy status restored after the redeploy probe.
// Usage: npm run smoke:p4b (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hashPassword, randomToken, sha256Hex } from "../server/lib/password.js";
import { hasPermission, ROLE_PERMISSIONS } from "../src/lib/admin/permissions.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
if (!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TAG = "smoke-p4b";
const SUPER = `${TAG}-super@example.test`;
const SUPER2 = `${TAG}-super2@example.test`;
const EDITOR = `${TAG}-editor@example.test`;
const SUPPORT = `${TAG}-support@example.test`;
const FIXED_EMAILS = [SUPER, SUPER2, EDITOR, SUPPORT];
const RUN = Date.now().toString(36);
const NEW_TEMP = `${TAG}-temp-${RUN}@example.test`;
const NEW_INVITE = `${TAG}-invite-${RUN}@example.test`;
const PASSWORD = "smoke-p4b-pass-1234";
const ROLE_NAMES = ["support", "editor", "super_admin"];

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
  return { status: res.status, data, text, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
}
const login = (email, password = PASSWORD) => call("/api/admin/auth/login", { method: "POST", body: { email, password } });
async function loginAs(email, password = PASSWORD) {
  const r = await login(email, password);
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  return r.cookie;
}

// ---------- A1. M03 matrix (spec) must equal permissions.js ----------
const M03 = {
  super_admin: [
    "dashboard.view", "content.edit", "media.view", "media.edit", "publish", "form_settings.manage", "inquiries.view",
    "inquiries.update", "inquiries.delete", "inquiries.export", "users.manage", "audit.view", "system.manage",
  ],
  editor: ["dashboard.view", "content.edit", "media.view", "media.edit", "publish"],
  support: ["dashboard.view", "media.view", "inquiries.view", "inquiries.update"],
};

// ---------- A2. probe table: one row per endpoint + method ----------
// perm: a permission from permissions.js, "login" (any signed-in user) or "public" (no session needed).
// path: concrete URL used for the probe; body: JSON body (harmless for roles that pass the gate).
const ID = "999999999";
const PROBES = [
  { route: "/api/admin/auth/login", method: "POST", perm: "public", body: {} },
  { route: "/api/admin/auth/logout", method: "POST", perm: "public" },
  { route: "/api/admin/auth/forgot", method: "POST", perm: "public", body: {} },
  { route: "/api/admin/auth/reset", method: "POST", perm: "public", body: {} },
  { route: "/api/admin/auth/change-password", method: "POST", perm: "login", body: {} },
  { route: "/api/admin/me", method: "GET", perm: "login" },
  { route: "/api/admin/dashboard", method: "GET", perm: "dashboard.view" },
  { route: "/api/admin/drafts", method: "GET", perm: "content.edit" },
  { route: "/api/admin/drafts/:key", method: "GET", perm: "content.edit", path: "/api/admin/drafts/site" },
  { route: "/api/admin/drafts/:key", method: "PUT", perm: "content.edit", path: "/api/admin/drafts/site", body: {} },
  { route: "/api/admin/diff", method: "GET", perm: "publish" },
  { route: "/api/admin/publish", method: "POST", perm: "publish", body: { summary: 1 } },
  { route: "/api/admin/versions", method: "GET", perm: "publish" },
  { route: "/api/admin/versions/:id/restore", method: "POST", perm: "publish", path: `/api/admin/versions/${ID}/restore`, body: {} },
  { route: "/api/admin/deploy-status", method: "GET", perm: "publish" },
  { route: "/api/admin/redeploy", method: "POST", perm: "system.manage" },
  { route: "/api/admin/media", method: "GET", perm: "media.view" },
  { route: "/api/admin/media", method: "POST", perm: "media.edit", body: {} },
  { route: "/api/admin/media/:id", method: "GET", perm: "media.view", path: `/api/admin/media/${ID}` },
  { route: "/api/admin/media/:id", method: "PATCH", perm: "media.edit", path: `/api/admin/media/${ID}`, body: {} },
  { route: "/api/admin/media/:id", method: "DELETE", perm: "media.edit", path: `/api/admin/media/${ID}` },
  { route: "/api/admin/media/:id/file", method: "GET", perm: "media.view", path: `/api/admin/media/${ID}/file` },
  { route: "/api/admin/media/:id/restore", method: "POST", perm: "media.edit", path: `/api/admin/media/${ID}/restore` },
  { route: "/api/admin/form-settings", method: "GET", perm: "form_settings.manage" },
  { route: "/api/admin/form-settings", method: "PUT", perm: "form_settings.manage", body: {} },
  { route: "/api/admin/form-settings/test-email", method: "POST", perm: "form_settings.manage" },
  { route: "/api/admin/inquiries", method: "GET", perm: "inquiries.view" },
  { route: "/api/admin/inquiries/unread", method: "GET", perm: "inquiries.view" },
  { route: "/api/admin/inquiries/:id", method: "GET", perm: "inquiries.view", path: `/api/admin/inquiries/${ID}` },
  { route: "/api/admin/inquiries/:id", method: "PATCH", perm: "inquiries.update", path: `/api/admin/inquiries/${ID}`, body: {} },
  { route: "/api/admin/inquiries/:id", method: "DELETE", perm: "inquiries.delete", path: `/api/admin/inquiries/${ID}` },
  { route: "/api/admin/inquiries/:id/notes", method: "POST", perm: "inquiries.update", path: `/api/admin/inquiries/${ID}/notes`, body: {} },
  { route: "/api/admin/inquiries/export.csv", method: "GET", perm: "inquiries.export" },
  { route: "/api/admin/users", method: "GET", perm: "users.manage" },
  { route: "/api/admin/users", method: "POST", perm: "users.manage", body: {} },
  { route: "/api/admin/users/:id", method: "PATCH", perm: "users.manage", path: `/api/admin/users/${ID}`, body: {} },
  { route: "/api/admin/users/:id/reset", method: "POST", perm: "users.manage", path: `/api/admin/users/${ID}/reset` },
  { route: "/api/admin/audit", method: "GET", perm: "audit.view" },
  { route: "/api/admin/system", method: "GET", perm: "system.manage" },
  { route: "/api/admin/system/settings", method: "PUT", perm: "system.manage", body: {} },
  { route: "/api/admin/system/maintenance", method: "POST", perm: "system.manage" },
  { route: "/api/admin/system/export", method: "GET", perm: "system.manage" },
  { route: "/api/admin/system/import", method: "POST", perm: "system.manage", body: {} },
];

// Discover endpoint files → routes and exported methods.
const METHOD_EXPORTS = { onRequestGet: "GET", onRequestPost: "POST", onRequestPut: "PUT", onRequestPatch: "PATCH", onRequestDelete: "DELETE" };
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".js") ? [join(dir, e.name)] : []));
}
const adminDir = join(ROOT, "functions/api/admin");
const discovered = [];
for (const file of walk(adminDir)) {
  const rel = relative(adminDir, file).replace(/\.js$/, "");
  if (rel === "_middleware") continue;
  const route = `/api/admin/${rel}`.replace(/\/index$/, "").replace(/\[([^\]]+)\]/g, ":$1");
  const source = readFileSync(file, "utf8");
  const methods = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(onRequest\w*)/g)].map((m) => m[1]);
  for (const name of methods) {
    if (name === "onRequest") discovered.push({ route, method: "ANY", file: rel });
    else discovered.push({ route, method: METHOD_EXPORTS[name] || name, file: rel });
  }
}

// ---------- start ----------
console.log(`Smoke P4b against ${BASE}`);
console.log("M03 matrix");
for (const role of Object.keys(M03)) {
  check(`permissions.js ${role} = spec M03`, JSON.stringify([...ROLE_PERMISSIONS[role]].sort()) === JSON.stringify([...M03[role]].sort()));
}
check("permissions.js has no extra roles", JSON.stringify(Object.keys(ROLE_PERMISSIONS).sort()) === JSON.stringify(Object.keys(M03).sort()));

console.log("Endpoint coverage");
const key = (x) => `${x.method} ${x.route}`;
const probeKeys = new Set(PROBES.map(key));
const discoveredKeys = new Set(discovered.map(key));
const uncovered = discovered.filter((d) => !probeKeys.has(key(d)));
const stale = PROBES.filter((p) => !discoveredKeys.has(key(p)));
check(`every endpoint + method has a probe (${discovered.length} found)`, uncovered.length === 0, uncovered.map(key).join(", "));
check("no probe for a missing endpoint", stale.length === 0, stale.map(key).join(", "));
check("every probe permission exists in permissions.js", PROBES.every((p) => ["public", "login"].includes(p.perm) || M03.super_admin.includes(p.perm)));

try {
  await fetch(`${BASE}/`);
} catch {
  console.error("Local server not reachable. Start it first: npm run dev:full");
  process.exit(2);
}

// ---------- setup ----------
const auditStart = Number(one("SELECT COALESCE(MAX(id), 0) AS n FROM audit_log").n);
const latestBefore = one("SELECT id, deploy_status, deploy_id, deploy_started_at FROM content_versions ORDER BY id DESC LIMIT 1") || null;
const { hash, salt } = await hashPassword(PASSWORD);
const started = Date.now();
sql(
  [
    [SUPER, "P4b 超管", "super_admin"],
    [SUPER2, "P4b 超管二", "super_admin"],
    [EDITOR, "P4b 編輯者", "editor"],
    [SUPPORT, "P4b 客服", "support"],
  ]
    .map(
      ([email, name, role]) => `DELETE FROM login_attempts WHERE email = ${q(email)};
INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
VALUES (${q(email)}, ${q(name)}, ${q(role)}, ${q(hash)}, ${q(salt)}, 0, 'active', 0, ${started})
ON CONFLICT(email) DO UPDATE SET role=excluded.role, name=excluded.name, password_hash=excluded.password_hash,
  password_salt=excluded.password_salt, must_change_password=0, status='active', failed_count=0, locked_until=NULL, last_login_at=NULL;`,
    )
    .join("\n"),
);
const ids = Object.fromEntries(sql(`SELECT email, id FROM admin_users WHERE email IN (${FIXED_EMAILS.map(q).join(", ")})`).map((r) => [r.email, r.id]));
const allTestEmails = () => sql(`SELECT email FROM admin_users WHERE email LIKE '${TAG}-%@example.test'`).map((r) => r.email);

try {
  const cookies = { super_admin: await loginAs(SUPER), editor: await loginAs(EDITOR), support: await loginAs(SUPPORT) };

  // ---------- A3. permission matrix ----------
  console.log("Permission matrix (anonymous / support / editor / super_admin)");
  const gaps = [];
  for (const probe of PROBES) {
    const path = probe.path || probe.route;
    const label = `${probe.method} ${path}`;
    const anon = await call(path, { method: probe.method, body: probe.body });
    if (probe.perm === "public") {
      if (anon.status === 401 || anon.status === 403 || anon.status >= 500) gaps.push(`${label} anonymous → ${anon.status}`);
      continue; // role probes would e.g. log the session out
    }
    if (anon.status !== 401) gaps.push(`${label} anonymous → ${anon.status} (expected 401)`);
    for (const role of ROLE_NAMES) {
      const r = await call(path, { method: probe.method, body: probe.body, cookie: cookies[role] });
      const allowed = probe.perm === "login" || hasPermission(role, probe.perm);
      const okStatus = allowed ? r.status !== 401 && r.status !== 403 && r.status < 500 : r.status === 403;
      if (!okStatus) gaps.push(`${label} ${role} → ${r.status} (expected ${allowed ? "allowed" : "403"}) ${r.data?.code || ""}`);
    }
  }
  check(`${PROBES.length} endpoint probes × 4 callers match permissions.js`, gaps.length === 0, `\n      ${gaps.join("\n      ")}`);

  // ---------- B. account rules ----------
  console.log("Account management");
  const superCookie = cookies.super_admin;
  let r = await call("/api/admin/users", { cookie: superCookie });
  const listed = r.data?.users?.find((u) => u.email === EDITOR);
  check("list shows name, email, role, status, last login", r.status === 200 && listed && listed.name === "P4b 編輯者" && listed.role === "editor" && listed.status === "active" && listed.lastLoginAt > 0);
  check("list exposes no password data", r.status === 200 && !/password_hash|password_salt|pbkdf2/.test(r.text));
  check("list marks the caller", r.data?.selfId === ids[SUPER]);

  r = await call("/api/admin/users", { method: "POST", cookie: superCookie, body: { name: "x", email: "bad", role: "editor", mode: "password" } });
  check("invalid e-mail → 400", r.status === 400 && r.data.code === "invalid-email");
  r = await call("/api/admin/users", { method: "POST", cookie: superCookie, body: { name: "x", email: NEW_TEMP, role: "owner", mode: "password" } });
  check("invalid role → 400", r.status === 400 && r.data.code === "invalid-role");
  r = await call("/api/admin/users", { method: "POST", cookie: superCookie, body: { name: "x", email: EDITOR.toUpperCase(), role: "editor", mode: "password" } });
  check("duplicate e-mail (any case) → 409", r.status === 409 && r.data.code === "email-exists");

  // temporary password
  r = await call("/api/admin/users", { method: "POST", cookie: superCookie, body: { name: "P4b 臨時", email: NEW_TEMP, role: "support", mode: "password" } });
  const tempPassword = r.data?.temporaryPassword;
  check("create with temporary password → 200, password returned once", r.status === 200 && typeof tempPassword === "string" && tempPassword.length >= 10);
  const tempRow = one(`SELECT id, must_change_password, password_hash FROM admin_users WHERE email = ${q(NEW_TEMP)}`);
  check("temporary password stored hashed, must change", tempRow?.must_change_password === 1 && !tempRow.password_hash.includes(tempPassword));
  r = await call("/api/admin/users", { cookie: superCookie });
  check("temporary password never shown again in the list", !r.text.includes(tempPassword));
  r = await login(NEW_TEMP, tempPassword);
  check("login with temporary password → mustChangePassword", r.status === 200 && r.data.user.mustChangePassword === true);
  const tempCookie = r.cookie;
  r = await call("/api/admin/inquiries", { cookie: tempCookie });
  check("before changing it, other APIs → 403 must-change-password", r.status === 403 && r.data.code === "must-change-password");
  r = await call("/api/admin/auth/change-password", { method: "POST", cookie: tempCookie, body: { currentPassword: tempPassword, newPassword: PASSWORD } });
  check("change temporary password → 200", r.status === 200);
  r = await call("/api/admin/inquiries", { cookie: tempCookie });
  check("after change, role permissions apply (support → inquiries 200)", r.status === 200);

  // invitation
  r = await call("/api/admin/users", { method: "POST", cookie: superCookie, body: { name: "P4b 邀請", email: NEW_INVITE, role: "editor", mode: "invite" } });
  check("create with invitation → 200, mail sent (logged locally), no password returned", r.status === 200 && r.data.mailSent === true && !("temporaryPassword" in r.data));
  const inviteId = r.data?.user?.id;
  const invite = one(`SELECT id, created_at, expires_at, used_at FROM password_resets WHERE user_id = ${q(inviteId)} ORDER BY id DESC LIMIT 1`);
  check("invitation link valid 24h", invite && invite.expires_at - invite.created_at === 24 * 60 * 60 * 1000 && invite.used_at === null);
  r = await login(NEW_INVITE, PASSWORD);
  check("invited account cannot log in before setting a password", r.status === 401);
  // Only the hash is stored, so give that same invitation row a token the test knows.
  const inviteToken = randomToken();
  sql(`UPDATE password_resets SET token_hash = ${q(await sha256Hex(inviteToken))} WHERE id = ${invite.id}`);
  r = await call("/api/admin/auth/reset", { method: "POST", body: { token: inviteToken, password: PASSWORD } });
  check("invitation link sets the password → 200", r.status === 200);
  r = await call("/api/admin/auth/reset", { method: "POST", body: { token: inviteToken, password: "another-pass-5555" } });
  check("invitation link works only once → 400", r.status === 400 && r.data.code === "invalid-token");
  r = await login(NEW_INVITE, PASSWORD);
  check("invited user logs in, no forced change", r.status === 200 && r.data.user.mustChangePassword === false && r.data.user.role === "editor");

  // self protection
  r = await call(`/api/admin/users/${ids[SUPER]}`, { method: "PATCH", cookie: superCookie, body: { status: "disabled" } });
  check("disable yourself → 400", r.status === 400 && r.data.code === "self-disable");
  r = await call(`/api/admin/users/${ids[SUPER]}`, { method: "PATCH", cookie: superCookie, body: { role: "editor" } });
  check("demote yourself → 400", r.status === 400 && r.data.code === "self-role");
  r = await call(`/api/admin/users/${ids[SUPER]}`, { method: "PATCH", cookie: superCookie, body: { name: "P4b 超管（改名）" } });
  check("rename yourself → 200", r.status === 200 && r.data.user.name === "P4b 超管（改名）");

  // edit role of someone else: takes effect on their current session
  const editorCookie = cookies.editor;
  r = await call(`/api/admin/users/${ids[EDITOR]}`, { method: "PATCH", cookie: superCookie, body: { role: "support" } });
  check("change another user's role → 200", r.status === 200 && r.data.user.role === "support");
  r = await call("/api/admin/me", { cookie: editorCookie });
  check("new role applies to the existing session immediately", r.status === 200 && r.data.user.role === "support" && r.data.permissions.includes("inquiries.view"));
  r = await call(`/api/admin/users/${ids[EDITOR]}`, { method: "PATCH", cookie: superCookie, body: { role: "editor" } });
  check("role changed back", r.status === 200);
  r = await call(`/api/admin/users/${ids[EDITOR]}`, { method: "PATCH", cookie: superCookie, body: { status: "paused" } });
  check("invalid status → 400", r.status === 400 && r.data.code === "invalid-status");

  // disable / enable
  const pending = randomToken();
  sql(`INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (${ids[EDITOR]}, ${q(await sha256Hex(pending))}, ${Date.now()}, ${Date.now() + 30 * 60 * 1000})`);
  r = await call(`/api/admin/users/${ids[EDITOR]}`, { method: "PATCH", cookie: superCookie, body: { status: "disabled" } });
  check("disable another user → 200", r.status === 200 && r.data.user.status === "disabled");
  check("disabled user's sessions deleted", Number(one(`SELECT COUNT(*) AS n FROM admin_sessions WHERE user_id = ${ids[EDITOR]}`).n) === 0);
  r = await call("/api/admin/me", { cookie: editorCookie });
  check("disabled user's session rejected → 401", r.status === 401);
  check("disabled user's unused password links voided", Number(one(`SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ${ids[EDITOR]} AND used_at IS NULL`).n) === 0);
  r = await login(EDITOR);
  check("disabled user cannot log in", r.status === 401);
  r = await call(`/api/admin/users/${ids[EDITOR]}/reset`, { method: "POST", cookie: superCookie });
  check("reset mail for a disabled user → 400", r.status === 400 && r.data.code === "user-disabled");
  r = await call(`/api/admin/users/${ids[EDITOR]}`, { method: "PATCH", cookie: superCookie, body: { status: "active" } });
  check("enable again → 200", r.status === 200 && r.data.user.status === "active");
  r = await login(EDITOR);
  check("re-enabled user can log in", r.status === 200);

  // reset mail
  r = await call(`/api/admin/users/${ids[EDITOR]}/reset`, { method: "POST", cookie: superCookie });
  const resetRow = one(`SELECT created_at, expires_at FROM password_resets WHERE user_id = ${ids[EDITOR]} AND used_at IS NULL ORDER BY id DESC LIMIT 1`);
  check("send reset mail → 200, 30-minute link", r.status === 200 && resetRow && resetRow.expires_at - resetRow.created_at === 30 * 60 * 1000);
  r = await call(`/api/admin/users/${ids[SUPER2]}/reset`, { method: "POST", cookie: superCookie });
  const reinvite = one(`SELECT created_at, expires_at FROM password_resets WHERE user_id = ${ids[SUPER2]} AND used_at IS NULL ORDER BY id DESC LIMIT 1`);
  check("never-logged-in user gets a 24h invitation again", r.status === 200 && reinvite && reinvite.expires_at - reinvite.created_at === 24 * 60 * 60 * 1000);

  // last active super admin — deterministic, on an in-memory copy of the schema with the real handler
  console.log("Last active super admin");
  await lastSuperAdminHandlerTest();

  // live race: SUPER and SUPER2 disable each other at the same time
  const otherSupers = Number(
    one(`SELECT COUNT(*) AS n FROM admin_users WHERE role = 'super_admin' AND status = 'active' AND email NOT IN (${q(SUPER)}, ${q(SUPER2)})`).n,
  );
  if (otherSupers > 0) {
    console.log(`  - live race skipped: ${otherSupers} other active super admin(s) in the local database`);
  } else {
    const super2Cookie = await loginAs(SUPER2);
    const [a, b] = await Promise.all([
      call(`/api/admin/users/${ids[SUPER2]}`, { method: "PATCH", cookie: superCookie, body: { status: "disabled" } }),
      call(`/api/admin/users/${ids[SUPER]}`, { method: "PATCH", cookie: super2Cookie, body: { status: "disabled" } }),
    ]);
    const active = Number(one(`SELECT COUNT(*) AS n FROM admin_users WHERE role = 'super_admin' AND status = 'active' AND email IN (${q(SUPER)}, ${q(SUPER2)})`).n);
    const invariant = active === 1 && [a.status, b.status].filter((s) => s === 200).length === 1;
    const sawGuard = a.data?.code === "last-super-admin" || b.data?.code === "last-super-admin";
    console.log(`    race results: ${a.status} ${a.data?.code || ""} / ${b.status} ${b.data?.code || ""}`);
    check("concurrent mutual disable: exactly one wins, 1 active super admin left", invariant);
    console.log(`  - guard response observed in the race: ${sawGuard ? "yes" : "no (the loser was already signed out → 401; the handler test above covers the guard)"}`);
  }

  // audit
  const actions = sql(`SELECT action FROM audit_log WHERE id > ${auditStart} AND actor_id = ${ids[SUPER]}`).map((x) => x.action);
  for (const action of ["user_created", "user_invited", "user_updated", "user_disabled", "user_enabled", "user_reset_sent"]) {
    check(`audit_log has ${action}`, actions.includes(action));
  }
} catch (error) {
  failures.push(String(error));
  console.log(`  ✗ ${error}`);
} finally {
  // ---------- cleanup ----------
  const emails = allTestEmails();
  const list = emails.map(q).join(", ") || "''";
  sql(`${latestBefore ? `UPDATE content_versions SET deploy_status = ${q(latestBefore.deploy_status)}, deploy_id = ${q(latestBefore.deploy_id)}, deploy_started_at = ${q(latestBefore.deploy_started_at)} WHERE id = ${latestBefore.id};` : ""}
DELETE FROM audit_log WHERE id > ${auditStart} AND (actor_id IN (SELECT id FROM admin_users WHERE email IN (${list})) OR target IN (${list}));
DELETE FROM login_attempts WHERE email IN (${list});
DELETE FROM password_resets WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${list}));
UPDATE admin_users SET status = 'disabled' WHERE email IN (${list});
DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${list}));`);
  check("cleanup: all test accounts disabled", Number(one(`SELECT COUNT(*) AS n FROM admin_users WHERE email IN (${list}) AND status = 'active'`).n) === 0);
}

// Runs the real PATCH handler against node:sqlite with the project migrations, simulating the race where the
// acting super admin has just been disabled by someone else between the session check and the update.
async function lastSuperAdminHandlerTest() {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join(ROOT, "migrations", file), "utf8"));
  const stmt = (text) => ({
    args: [],
    bind(...args) {
      return { ...this, args };
    },
    async first(col) {
      const row = db.prepare(text).get(...this.args) ?? null;
      return col ? row?.[col] ?? null : row;
    },
    async all() {
      return { results: db.prepare(text).all(...this.args) };
    },
    async run() {
      const r = db.prepare(text).run(...this.args);
      return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
    runSync() {
      const r = db.prepare(text).run(...this.args);
      return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  const DB = {
    prepare: stmt,
    async batch(list) {
      db.exec("BEGIN");
      try {
        const out = list.map((s) => s.runSync());
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const now = Date.now();
  db.exec(`INSERT INTO admin_users (id, email, name, role, password_hash, password_salt, status, created_at) VALUES
    (1, 'a@example.test', 'A', 'super_admin', 'x', 'x', 'disabled', ${now}),
    (2, 't@example.test', 'T', 'super_admin', 'x', 'x', 'active', ${now}),
    (3, 'e@example.test', 'E', 'editor', 'x', 'x', 'active', ${now});
    INSERT INTO admin_sessions (user_id, token_hash, created_at, expires_at, last_seen_at) VALUES (2, 'h2', ${now}, ${now + 1e6}, ${now});`);
  const { onRequestPatch } = await import(pathToFileURL(join(ROOT, "functions/api/admin/users/[id].js")).href);
  const patch = (id, body) =>
    onRequestPatch({
      request: new Request(`http://localhost/api/admin/users/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      env: { DB },
      params: { id: String(id) },
      data: { auth: { session: { id: 99 }, user: { id: 1, role: "super_admin", email: "a@example.test", name: "A" } } },
    });
  let res = await patch(2, { status: "disabled" });
  let data = await res.json();
  check("disabling the last active super admin → 400 last-super-admin", res.status === 400 && data.code === "last-super-admin");
  res = await patch(2, { role: "editor" });
  data = await res.json();
  check("demoting the last active super admin → 400 last-super-admin", res.status === 400 && data.code === "last-super-admin");
  const t = db.prepare("SELECT role, status FROM admin_users WHERE id = 2").get();
  check("last super admin unchanged and still signed in", t.role === "super_admin" && t.status === "active" && db.prepare("SELECT COUNT(*) AS n FROM admin_sessions WHERE user_id = 2").get().n === 1);
  res = await patch(3, { status: "disabled" });
  check("disabling a non-super-admin still works", res.status === 200);
  db.exec("UPDATE admin_users SET status = 'active' WHERE id = 1");
  res = await patch(2, { status: "disabled" });
  check("with another active super admin, disabling works and revokes sessions", res.status === 200 && db.prepare("SELECT COUNT(*) AS n FROM admin_sessions WHERE user_id = 2").get().n === 0);
  check("handler wrote audit rows", db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'user_disabled'").get().n === 2);
  db.close();
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
