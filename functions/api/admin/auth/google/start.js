import { callbackPath, challenge, config, flowCookie } from "../../../../../server/lib/google.js";
import { randomToken } from "../../../../../server/lib/password.js";
import { fail, ok } from "../../../../../server/lib/http.js";

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const settings = config(env, url);
  if (url.searchParams.has("status")) return ok({ enabled: !!settings, localFake: settings?.fake === true });
  if (!settings) return fail(503, "not-configured", "尚未設定");

  const state = randomToken();
  const verifier = randomToken();
  const proof = await challenge(verifier);
  const headers = { "Set-Cookie": flowCookie([state, verifier, Date.now()].join(".")), "Referrer-Policy": "no-referrer" };
  if (settings.fake) {
    const link = role => callbackPath + "?state=" + state + "&amp;code=" + role + "." + proof;
    return new Response(`<meta charset="utf-8"><a href="${link("admin")}">測試管理員</a> <a href="${link("guest")}">非管理員</a>`,
      { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
  }
  const params = new URLSearchParams({
    client_id: settings.id, redirect_uri: url.origin + callbackPath, response_type: "code",
    scope: "openid email", state, code_challenge: proof, code_challenge_method: "S256",
  });
  return new Response(null, { status: 302, headers: { ...headers, Location: "https://accounts.google.com/o/oauth2/v2/auth?" + params } });
}
