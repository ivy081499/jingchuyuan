// Small fetch wrapper for /api/admin/*. Returns { ok, status, data }.
const GENERIC_ERROR = "連線發生問題，請稍後再試";

export async function api(path, { method = "GET", body } = {}) {
  try {
    const response = await fetch(`/api/admin${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok && data?.ok === true, status: response.status, data: data || { message: GENERIC_ERROR } };
  } catch {
    return { ok: false, status: 0, data: { message: GENERIC_ERROR } };
  }
}
