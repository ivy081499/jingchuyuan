// Role probes use synthetic sessions in the smoke runner's isolated local SQLite database.
import { randomToken, sha256Hex } from "../server/lib/password.js";

export async function smokeSession(sql, email) {
  if (!/^[\w.+-]+@example\.test$/.test(email)) throw new Error("只接受本機測試信箱");
  const token = randomToken(32);
  const now = Date.now();
  sql(`INSERT INTO admin_sessions(user_id, token_hash, created_at, expires_at, last_seen_at)
    SELECT id, '${await sha256Hex(token)}', ${now}, ${now + 7200000}, ${now}
    FROM admin_users WHERE email = '${email}' AND status = 'active';
    UPDATE admin_users SET last_login_at = ${now} WHERE email = '${email}' AND status = 'active';`);
  return "jcy_admin_session=" + token;
}
