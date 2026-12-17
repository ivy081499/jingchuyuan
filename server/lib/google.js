import { fromBase64, toBase64 } from "./password.js";

export const callbackPath = "/api/admin/auth/google/callback";

export function config(env, url) {
  if (env.LOCAL_FAKE_GOOGLE === "1" && ["localhost", "127.0.0.1"].includes(url.hostname)) {
    return { fake: true, id: "local" };
  }
  if (env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()) {
    return { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET };
  }
}

export function flowCookie(value = "") {
  return "__Host-jcy_google=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + (value ? 600 : 0);
}

const encode = text => new TextEncoder().encode(text);
export async function challenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", encode(verifier));
  return toBase64(new Uint8Array(digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

const decode = part => fromBase64(part.replaceAll("-", "+").replaceAll("_", "/"));
const parse = part => JSON.parse(new TextDecoder().decode(decode(part)));

async function signedClaims(jwt) {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const { alg, kid } = parse(header);
  if (alg !== "RS256" || !kid) return null;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Google keys unavailable");
  const jwk = (await response.json()).keys.find(key => key.kid === kid && key.alg === alg);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(key.algorithm.name, key, decode(signature), encode(header + "." + payload));
  return valid ? parse(payload) : null;
}

async function fakeToken(code, verifier) {
  const [role, proof] = code.split(".");
  if (proof !== await challenge(verifier) || !["admin", "guest"].includes(role)) return null;
  return { iss: "accounts.google.com", aud: "local", exp: Date.now() / 1000 + 60,
    email_verified: true, email: "Google-" + role + "@example.test" };
}

export async function exchange(settings, url, code, verifier) {
  if (settings.fake) return fakeToken(code, verifier);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      client_id: settings.id, client_secret: settings.secret, code, code_verifier: verifier,
      grant_type: "authorization_code", redirect_uri: url.origin + callbackPath,
    }),
  });
  if (!response.ok) return null;
  return signedClaims((await response.json()).id_token);
}

export function verifiedEmail(claims, id) {
  if (!["accounts.google.com", "https://accounts.google.com"].includes(claims?.iss)
    || claims.aud !== id || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000
    || claims.email_verified !== true || typeof claims.email !== "string"
    || claims.email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(claims.email)) return null;
  return claims.email.toLowerCase();
}
