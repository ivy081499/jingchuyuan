import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { onRequestGet as start } from "../functions/api/admin/auth/google/start.js";
import { onRequestGet as callback } from "../functions/api/admin/auth/google/callback.js";
import { challenge, callbackPath } from "../server/lib/google.js";

const base = "https://admin.example.test";
const begin = (env, origin = base) => start({ request: new Request(origin + "/api/admin/auth/google/start"), env });
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const key = { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");

test("本機綁定在外部網域無效", async () => {
  const env = { LOCAL_FAKE_GOOGLE: "1" };
  assert.equal((await begin(env)).status, 503);
  assert.equal((await begin(env, "http://127.0.0.1:3100")).status, 200);
});

for (const [name, override] of Object.entries({
  success: {}, state: {}, stale: {}, disabled: {}, unknown: {}, locked: {}, limited: {}, signature: {},
  issuer: { iss: "unknown" }, audience: { aud: "other" }, expired: { exp: 1 }, unverified: { email_verified: false },
})) {
  test(name, async t => {
    const writes = [];
    const env = { GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "dummy", DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          run: () => writes.push([sql, ...args]),
          first() {
            if (sql.includes("COUNT")) return name === "limited" ? 20 : 0;
            assert.match(sql, /COLLATE NOCASE/);
            assert.equal(args[0], "admin@example.test");
            return name === "unknown" ? null : { id: 1, email: args[0], status: name === "disabled" ? "disabled" : "active",
              locked_until: name === "locked" ? Date.now() + 5000 : null };
          },
        }) };
      },
    } };
    const response = await begin(env);
    const params = new URL(response.headers.get("Location")).searchParams;
    assert.equal(params.get("scope"), "openid email");
    let cookie = response.headers.get("Set-Cookie");
    assert.match(cookie, /Secure; HttpOnly; SameSite=Lax; Max-Age=600/);
    cookie = cookie.split(";")[0];
    if (name === "stale") cookie = cookie.replace(/\.\d+$/, ".1");
    const claims = { iss: "https://accounts.google.com", aud: "test", exp: Date.now()/1000 + 60,
      email: "Admin@example.test", email_verified: true, ...override };
    const data = encode({ alg: key.alg, kid: key.kid }) + "." + encode(claims);
    const signature = sign("sha256", Buffer.from(data), privateKey).toString("base64url");
    const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
      if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [key] });
      assert.equal(url, "https://oauth2.googleapis.com/token");
      assert.equal(options.body.get("redirect_uri"), base + callbackPath);
      assert.equal(await challenge(options.body.get("code_verifier")), params.get("code_challenge"));
      return Response.json({ id_token: data + "." + (name === "signature" ? "AAAA" : signature) });
    });
    const state = name === "state" ? "bad" : params.get("state");
    const request = new Request(base + callbackPath + "?code=test&state=" + state, { headers: { cookie } });
    const result = await callback({ env, request });
    assert.equal(result.status, 303);
    assert.match(result.headers.get("Set-Cookie"), /Max-Age=0/);
    assert.equal(result.headers.has("Location"), true);
    assert.equal(mock.mock.callCount(), ["state", "stale", "limited"].includes(name) ? 0 : 2);
    const success = name === "success";
    assert.equal(result.headers.get("Set-Cookie").includes("jcy_admin_session="), success);
    assert.equal(writes.filter(([sql]) => sql.includes("admin_sessions")).length, Number(success));
    assert.equal(writes.filter(row => row.includes("Google 登入")).length, Number(success));
    if (["unknown", "disabled"].includes(name)) assert.equal(result.headers.get("Location"), "/admin/?google=denied");
  });
}

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { onRequestPost as forgot } from "../functions/api/admin/auth/forgot.js";
import { onRequestPost as reset } from "../functions/api/admin/auth/reset.js";
import { onRequestPost as sendReset } from "../functions/api/admin/users/[id]/reset.js";
import { hashPassword, sha256Hex } from "../server/lib/password.js";
import { onRequestPost as rescue } from "../functions/api/admin/auth/login.js";
import { onRequestPost as create } from "../functions/api/admin/users/index.js";
import { onRequestDelete as remove } from "../functions/api/admin/users/[id].js";

test("救援限超管、最後超管保護、Google 名單新增與移除", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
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
  const env = { DB, LOCAL_FAKE_GOOGLE: "1" };
  const origin = "http://127.0.0.1:3100";
  const data = { auth: { user: { id: 1, role: "super_admin" } } };
  const request = body => new Request(origin, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const password = "test-rescue-123";
  const { hash, salt } = await hashPassword(password);
  const email = "google-guest@example.test";
  const root = "root@example.test";
  db.prepare("INSERT INTO admin_users(email,role,password_hash,password_salt,created_at) VALUES (?, 'super_admin', ?, ?, 1)").run(root, hash, salt);
  const login = email => rescue({ env, request: request({ email, password }) });
  assert.equal((await login(root)).status, 200);
  assert.equal(db.prepare("SELECT summary FROM audit_log WHERE action='login_success'").get().summary, "緊急救援登入");
  const drop = id => remove({ env, data, request: request({}), params: { id } });
  assert.equal((await drop(1)).status, 400);
  data.auth.user.id = 99; // Stale session from another super admin.
  assert.equal((await (await drop(1)).json()).code, "last-super-admin");
  data.auth.user.id = 1;
  const google = async () => {
    const start = await begin(env, origin);
    const cookie = start.headers.get("set-cookie").split(";")[0];
    const link = (await start.text()).match(/href="([^"]+code=guest[^"]+)"/)[1].replace("&amp;", "&");
    const result = await callback({ env, request: new Request(origin + link, { headers: { cookie } }) });
    return result.headers.get("location");
  };
  assert.equal(await google(), "/admin/?google=denied");
  const add = () => create({ env, data, request: request({ name: "測試", email, role: "editor" }) });
  const account = await (await add()).json();
  assert.equal(account.user.mustChangePassword, false);
  assert.equal(account.temporaryPassword, undefined);
  assert.equal(await google(), "/admin/");
  db.prepare("UPDATE admin_users SET password_hash=?, password_salt=? WHERE email=?").run(hash, salt, email);
  assert.equal((await login(email)).status, 401);
  assert.deepEqual(await (await login(email)).json(), await (await login("unknown@example.test")).json());
  assert.equal((await forgot({ env, request: request({ email }) })).status, 200);
  assert.equal(db.prepare("SELECT count(*) n FROM password_resets").get().n, 0);
  assert.equal((await sendReset({ env, data, request: request({}), params: { id: account.user.id } })).status, 403);
  const token = "legacy-link";
  db.prepare("INSERT INTO password_resets(user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(account.user.id, await sha256Hex(token), Date.now(), Date.now() + 60000);
  assert.equal((await (await reset({ env, request: request({ token, password }) })).json()).code, "invalid-token");
  assert.equal((await drop(account.user.id)).status, 200);
  assert.ok(db.prepare("SELECT used_at FROM password_resets").get().used_at);
  assert.equal(db.prepare("SELECT count(*) n FROM admin_sessions WHERE user_id=?").get(account.user.id).n, 0);
  assert.equal(await google(), "/admin/?google=denied");
  assert.equal((await add()).status, 200);
});
