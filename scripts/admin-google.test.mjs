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
