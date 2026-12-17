// Admin sessions: random token in an HttpOnly cookie, only its SHA-256 stored in D1.
import { getClientIp, isLocalRequest } from "./http.js";
import { randomToken, sha256Hex } from "./password.js";

export const SESSION_COOKIE = "jcy_admin_session";
export const COOKIE_PATH = "/api/admin";
export const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2h sliding
export const REMEMBER_MS = 7 * 24 * 60 * 60 * 1000; // 7d absolute
const TOUCH_INTERVAL_MS = 60 * 1000;

export function readSessionToken(request) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return "";
}

function cookieAttributes(request) {
  // Secure everywhere except plain-http localhost development.
  return `Path=${COOKIE_PATH}; HttpOnly; SameSite=Strict${isLocalRequest(request) ? "" : "; Secure"}`;
}

export function sessionCookie(request, token, remember) {
  const maxAge = remember ? `; Max-Age=${Math.floor(REMEMBER_MS / 1000)}` : "";
  return `${SESSION_COOKIE}=${token}; ${cookieAttributes(request)}${maxAge}`;
}

export const clearSessionCookie = (request) => `${SESSION_COOKIE}=; ${cookieAttributes(request)}; Max-Age=0`;

export async function createSession(env, request, userId, remember) {
  const token = randomToken(32);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO admin_sessions (user_id, token_hash, remember, created_at, expires_at, last_seen_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      userId,
      await sha256Hex(token),
      remember ? 1 : 0,
      now,
      now + (remember ? REMEMBER_MS : IDLE_TIMEOUT_MS),
      now,
      getClientIp(request),
      (request.headers.get("User-Agent") || "").slice(0, 300),
    )
    .run();
  return token;
}

/**
 * Resolves the current session. Returns { session, user } or null.
 * Expired sessions and sessions of disabled users are deleted.
 */
export async function loadSession(env, request) {
  const token = readSessionToken(request);
  if (!token || token.length > 100) return null;

  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.remember, s.expires_at, s.last_seen_at,
            u.id, u.email, u.name, u.role, u.status, u.must_change_password
       FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
  )
    .bind(await sha256Hex(token))
    .first();
  if (!row) return null;

  const now = Date.now();
  if (row.expires_at <= now || row.status !== "active") {
    await env.DB.prepare("DELETE FROM admin_sessions WHERE id = ?").bind(row.session_id).run();
    return null;
  }

  if (now - row.last_seen_at > TOUCH_INTERVAL_MS) {
    const expiresAt = row.remember ? row.expires_at : now + IDLE_TIMEOUT_MS;
    await env.DB.prepare("UPDATE admin_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?")
      .bind(now, expiresAt, row.session_id)
      .run();
  }

  return {
    session: { id: row.session_id, remember: Boolean(row.remember) },
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      mustChangePassword: row.role === "super_admin" && Boolean(row.must_change_password),
    },
  };
}

export const deleteSession = (env, sessionId) => env.DB.prepare("DELETE FROM admin_sessions WHERE id = ?").bind(sessionId).run();

export function deleteUserSessions(env, userId, exceptSessionId = null) {
  if (exceptSessionId == null) {
    return env.DB.prepare("DELETE FROM admin_sessions WHERE user_id = ?").bind(userId).run();
  }
  return env.DB.prepare("DELETE FROM admin_sessions WHERE user_id = ? AND id != ?").bind(userId, exceptSessionId).run();
}
