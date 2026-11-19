// Turnstile check — only enforced when TURNSTILE_SECRET_KEY is configured.
import { getClientIp } from "./http.js";

const TURNSTILE_API_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(env, request, token) {
  if (!env.TURNSTILE_SECRET_KEY) return true;
  if (typeof token !== "string" || !token || token.length > 4096) return false;

  try {
    const response = await fetch(TURNSTILE_API_URL, {
      method: "POST",
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: getClientIp(request) }),
    });
    if (!response.ok) return false;
    const result = await response.json();
    return Boolean(result.success);
  } catch (error) {
    console.error("turnstile-verify-error", error instanceof Error ? error.message : String(error));
    return false;
  }
}
