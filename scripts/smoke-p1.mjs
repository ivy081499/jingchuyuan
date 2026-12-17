#!/usr/bin/env node
// P1 smoke test for admin auth, against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) in the LOCAL D1 database.
// Usage: npm run smoke:p1        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import http from "node:http";
import { hashPassword, randomToken, sha256Hex } from "../server/lib/password.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EMAIL = "smoke-p1-admin@example.test";
const UNKNOWN = "smoke-p1-nobody@example.test";
const IP_PROBE = "smoke-p1-ipthrottle@example.test";
const PASS_1 = "smoke-initial-pass-1";
const PASS_2 = "smoke-changed-pass-2";
const PASS_3 = "smoke-reset-pass-3";
const LOCK_PASS = "smoke-locked-wrong-x";

// ---------- helpers ----------
const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
function sql(command) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "-c", "wrangler.local.toml", "--json", "--command", command], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const parsed = JSON.parse(out);
  return parsed.flatMap((r) => r.results || []);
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

async function call(path, { method = "GET", body, cookie, origin = BASE } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (origin && method !== "GET") headers.Origin = origin;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const setCookie = res.headers.get("set-cookie") || "";
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data, setCookie, cookie: setCookie.split(";")[0] };
}
const login = (email, password, extra = {}) => call("/api/admin/auth/login", { method: "POST", body: { email, password, ...extra } });

// ---------- setup ----------
console.log(`Smoke P1 against ${BASE}`);
try {
  await fetch(`${BASE}/`);
} catch {
  console.error("Local server not reachable. Start it first: npm run dev:full");
  process.exit(2);
}

const initial = await hashPassword(PASS_1);
sql(`DELETE FROM login_attempts WHERE email LIKE 'smoke-p1-%@example.test';
DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email = ${q(EMAIL)});
DELETE FROM password_resets WHERE user_id IN (SELECT id FROM admin_users WHERE email = ${q(EMAIL)});
INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
VALUES (${q(EMAIL)}, '冒煙測試', 'super_admin', ${q(initial.hash)}, ${q(initial.salt)}, 1, 'active', 0, ${Date.now()})
ON CONFLICT(email) DO UPDATE SET role='super_admin', password_hash=excluded.password_hash, password_salt=excluded.password_salt,
  must_change_password=1, status='active', failed_count=0, locked_until=NULL;`);
const [{ id: userId }] = sql(`SELECT id FROM admin_users WHERE email = ${q(EMAIL)}`);

// ---------- tests ----------
console.log("Unauthorized / CSRF");
let r = await call("/api/admin/me");
check("GET /me without cookie → 401", r.status === 401 && r.data?.code === "unauthorized", JSON.stringify(r));
r = await call("/api/admin/me", { cookie: "jcy_admin_session=not-a-real-token" });
check("GET /me with bogus cookie → 401", r.status === 401);
r = await call("/api/admin/auth/login", { method: "POST", body: { email: EMAIL, password: PASS_1 }, origin: null });
check("login without Origin → 403 bad-origin", r.status === 403 && r.data?.code === "bad-origin");
r = await call("/api/admin/auth/login", { method: "POST", body: { email: EMAIL, password: PASS_1 }, origin: "https://evil.example" });
check("login from foreign Origin → 403", r.status === 403 && r.data?.code === "bad-origin");

console.log("Admin page headers");
{
  const res = await fetch(`${BASE}/admin/`);
  check("/admin/ cannot be framed, sends no Referer", res.headers.get("x-frame-options") === "DENY" && /frame-ancestors 'none'/.test(res.headers.get("content-security-policy") || "") && res.headers.get("referrer-policy") === "no-referrer");
}

console.log("Login");
// Without TURNSTILE_SECRET_KEY only localhost skips the bot check; any other host is refused.
{
  const status = await new Promise((resolve, reject) => {
    const url = new URL("/api/admin/auth/login", BASE);
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname, method: "POST", headers: { Host: "jcy.example.test", Origin: "http://jcy.example.test", "Content-Type": "application/json" } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve(JSON.parse(text).code));
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify({ email: "nobody@example.test", password: "x1234567890" }));
  });
  check("no Turnstile secret on a non-local host → refused", status === "turnstile-failed", status);
}
r = await login(EMAIL, "wrong-password-000");
check("wrong password → 401 invalid-credentials", r.status === 401 && r.data?.code === "invalid-credentials");
const wrongMsg = r.data?.message;
r = await login(UNKNOWN, "wrong-password-000");
check("unknown email → same 401 response", r.status === 401 && r.data?.message === wrongMsg);

r = await login(EMAIL, PASS_1);
check("correct password → 200", r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
check("cookie HttpOnly + SameSite=Strict + Path=/api/admin", /HttpOnly/i.test(r.setCookie) && /SameSite=Strict/i.test(r.setCookie) && /Path=\/api\/admin/.test(r.setCookie));
check("cookie without remember has no Max-Age", !/Max-Age/i.test(r.setCookie));
const cookieA = r.cookie;
const tokenA = cookieA.split("=")[1];

r = await call("/api/admin/me", { cookie: cookieA });
check("GET /me → 200 with mustChangePassword=true", r.status === 200 && r.data?.user?.email === EMAIL && r.data.user.mustChangePassword === true);
check("/me returns role permissions", Array.isArray(r.data?.permissions) && r.data.permissions.includes("content.edit") && r.data.permissions.includes("users.manage"));
r = await call("/api/admin/not-built-yet", { cookie: cookieA });
check("must-change user blocked from other admin APIs → 403", r.status === 403 && r.data?.code === "must-change-password");

const rows = sql(`SELECT token_hash FROM admin_sessions WHERE user_id = ${userId}`);
check("session token stored only as hash", rows.length === 1 && rows[0].token_hash === (await sha256Hex(tokenA)) && rows[0].token_hash !== tokenA);
const [stored] = sql(`SELECT password_hash FROM admin_users WHERE id = ${userId}`);
check("password stored as PBKDF2 hash (100k)", stored.password_hash.startsWith("pbkdf2_sha256$100000$") && !stored.password_hash.includes(PASS_1));

console.log("Change password");
r = await login(EMAIL, PASS_1, { remember: true });
check("second login with remember → Max-Age=604800", r.status === 200 && /Max-Age=604800/.test(r.setCookie));
const cookieB = r.cookie;
r = await call("/api/admin/auth/change-password", { method: "POST", cookie: cookieA, body: { currentPassword: "nope-nope-nope", newPassword: PASS_2 } });
check("change with wrong current password → 400", r.status === 400 && r.data?.code === "wrong-password");
r = await call("/api/admin/auth/change-password", { method: "POST", cookie: cookieA, body: { currentPassword: PASS_1, newPassword: "short" } });
check("change to <10 chars → 400 weak-password", r.status === 400 && r.data?.code === "weak-password");
r = await call("/api/admin/auth/change-password", { method: "POST", cookie: cookieA, body: { currentPassword: PASS_1, newPassword: PASS_2 } });
check("change password → 200", r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
r = await call("/api/admin/me", { cookie: cookieA });
check("current session kept, mustChangePassword=false", r.status === 200 && r.data?.user?.mustChangePassword === false);
r = await call("/api/admin/me", { cookie: cookieB });
check("other session revoked → 401", r.status === 401);
r = await login(EMAIL, PASS_1);
check("old password no longer works", r.status === 401);

console.log("Logout");
r = await call("/api/admin/auth/logout", { method: "POST", cookie: cookieA });
check("logout → 200 and clears cookie", r.status === 200 && /Max-Age=0/.test(r.setCookie));
r = await call("/api/admin/me", { cookie: cookieA });
check("session invalid after logout → 401", r.status === 401);

console.log("Lockout");
// Earlier steps left one consecutive failure ("old password no longer works"); start from zero.
sql(`DELETE FROM login_attempts WHERE email LIKE 'smoke-p1-%@example.test';
UPDATE admin_users SET failed_count = 0, locked_until = NULL WHERE id = ${userId};`);
const lockResults = [];
for (let i = 0; i < 5; i++) lockResults.push((await login(EMAIL, LOCK_PASS)).data?.code);
check("failures 1–4 → invalid-credentials", lockResults.slice(0, 4).every((c) => c === "invalid-credentials"), lockResults.join(","));
check("5th failure → locked", lockResults[4] === "locked", lockResults.join(","));
r = await login(EMAIL, PASS_2);
check("correct password while locked → 423 locked", r.status === 423 && r.data?.code === "locked");
const [lockRow] = sql(`SELECT locked_until FROM admin_users WHERE id = ${userId}`);
const lockMinutes = (lockRow.locked_until - Date.now()) / 60000;
check("lock lasts ~15 minutes", lockMinutes > 14 && lockMinutes <= 15, String(lockMinutes));
const unknownCodes = [];
for (let i = 0; i < 5; i++) unknownCodes.push((await login(UNKNOWN, LOCK_PASS)).data?.code);
check("unknown email behaves the same (locked after 5)", unknownCodes[4] === "locked" && unknownCodes[3] === "invalid-credentials", unknownCodes.join(","));

console.log("IP throttle");
const [{ ip }] = sql(`SELECT ip FROM login_attempts WHERE email = ${q(EMAIL)} ORDER BY id DESC LIMIT 1`);
const now = Date.now();
sql(Array.from({ length: 20 }, () => `INSERT INTO login_attempts (email, ip, at, success) VALUES (${q(IP_PROBE)}, ${q(ip)}, ${now}, 0);`).join("\n"));
r = await login(IP_PROBE, "whatever-password");
check("≥20 failures from one IP in 10 min → 429", r.status === 429 && r.data?.code === "too-many-attempts");
sql(`DELETE FROM login_attempts WHERE email LIKE 'smoke-p1-%@example.test'`);

console.log("Forgot / reset");
// The per-IP limit (10 requests / hour) counts earlier runs of this script too.
// Drop only this script's own request rows (LOCAL DB) so repeated runs stay independent.
sql(`DELETE FROM audit_log WHERE action = 'password_reset_requested' AND target IN (${q(EMAIL)}, ${q(UNKNOWN)})`);
const before = sql(`SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ${userId}`)[0].n;
const f1 = await call("/api/admin/auth/forgot", { method: "POST", body: { email: EMAIL } });
const f2 = await call("/api/admin/auth/forgot", { method: "POST", body: { email: UNKNOWN } });
check("forgot → same response for existing / unknown email", f1.status === 200 && f2.status === 200 && f1.data?.message === f2.data?.message);
// The link is created in the background (waitUntil), so allow it a moment.
let resets = [];
for (let i = 0; i < 10 && resets.length <= before; i++) {
  if (i) await new Promise((done) => setTimeout(done, 300));
  resets = sql(`SELECT token_hash, created_at, expires_at, used_at FROM password_resets WHERE user_id = ${userId} ORDER BY id DESC`);
}
check("forgot created one reset token (hashed, 30 min)", resets.length === before + 1 && resets[0].expires_at - resets[0].created_at === 30 * 60 * 1000 && /^[0-9a-f]{64}$/.test(resets[0].token_hash));

// Only the token hash is stored, so the test injects its own known token (the real
// link is printed by the dev mail logger in the wrangler console).
const token = randomToken();
const expired = randomToken();
const t = Date.now();
sql(`INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (${userId}, ${q(await sha256Hex(token))}, ${t}, ${t + 30 * 60 * 1000});
INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (${userId}, ${q(await sha256Hex(expired))}, ${t - 3600000}, ${t - 60000});`);
r = await call("/api/admin/auth/reset", { method: "POST", body: { token: expired, password: PASS_3 } });
check("expired token → 400 invalid-token", r.status === 400 && r.data?.code === "invalid-token");
r = await call("/api/admin/auth/reset", { method: "POST", body: { token, password: "short" } });
check("reset to weak password → 400", r.status === 400 && r.data?.code === "weak-password");
r = await call("/api/admin/auth/reset", { method: "POST", body: { token, password: PASS_3 } });
check("reset with valid token → 200", r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
r = await call("/api/admin/auth/reset", { method: "POST", body: { token, password: "another-pass-4444" } });
check("token is single-use → 400", r.status === 400 && r.data?.code === "invalid-token");
r = await login(EMAIL, PASS_3);
check("login with reset password → 200 (lock cleared)", r.status === 200);
r = await call("/api/admin/me", { cookie: r.cookie });
check("GET /me after reset → 200", r.status === 200 && r.data?.user?.email === EMAIL);

console.log("Audit trail");
const actions = sql(`SELECT DISTINCT action FROM audit_log WHERE target = ${q(EMAIL)}`).map((row) => row.action);
for (const action of ["login_success", "login_failed", "login_failed_locked", "login_locked", "password_changed", "logout", "password_reset_requested", "password_reset"]) {
  check(`audit_log has ${action}`, actions.includes(action));
}
const attempts = sql(`SELECT COUNT(*) AS n FROM login_attempts WHERE email = ${q(EMAIL)}`)[0].n;
check("login_attempts recorded", attempts > 0);

// ---------- cleanup ----------
sql(`UPDATE admin_users SET status='disabled' WHERE id = ${userId};
DELETE FROM admin_sessions WHERE user_id = ${userId};
DELETE FROM login_attempts WHERE email LIKE 'smoke-p1-%@example.test';`);

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
