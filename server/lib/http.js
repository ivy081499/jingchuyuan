// JSON helpers. Errors always use { ok: false, code, message }.
export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });

export const ok = (data = {}, headers = {}) => json({ ok: true, ...data }, 200, headers);

export const fail = (status, code, message, headers = {}) => json({ ok: false, code, message }, status, headers);

const MAX_BODY_BYTES = 16 * 1024;

/** Reads a small JSON object body; returns null when missing / invalid / too large. */
export async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const type = request.headers.get("Content-Type") || "";
  if (!type.toLowerCase().includes("application/json")) return null;
  const text = await request.text();
  if (text.length > maxBytes) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** String field or "" when missing / wrong type / too long. */
export const str = (value, max = 1000) => (typeof value === "string" && value.length <= max ? value : "");

export const normalizeEmail = (value) => str(value, 254).trim().toLowerCase();

export const getClientIp = (request) => request.headers.get("CF-Connecting-IP") || "unknown";

export const isLocalRequest = (request) => {
  const { hostname } = new URL(request.url);
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
};
