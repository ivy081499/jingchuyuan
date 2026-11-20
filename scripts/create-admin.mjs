#!/usr/bin/env node
// Creates an admin account in the LOCAL D1 database (wrangler --local only).
// Usage:
//   npm run admin:create -- --email you@example.com --password '至少10字元的密碼' [--name 名字] [--role super_admin|editor|support] [--must-change]
// The password may also be given via ADMIN_PASSWORD instead of --password.
// There is intentionally no option to target the remote database. For the first production super admin, add
// `--sql-out <file>`: the INSERT is only written to that file (nothing is executed); the owner then runs it with
// `npx wrangler d1 execute <database> --remote --file=<file>` (see CLOUDFLARE_DEPLOY.md) and deletes the file.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { checkPasswordPolicy, hashPassword } from "../server/lib/password.js";
import { isRole, ROLES } from "../src/lib/admin/permissions.js";

const args = process.argv.slice(2);
const getArg = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const email = String(getArg("email") || "").trim().toLowerCase();
const password = getArg("password") ?? process.env.ADMIN_PASSWORD ?? "";
const name = getArg("name") ?? "";
const role = getArg("role") ?? "super_admin";
const mustChange = args.includes("--must-change");
const sqlOut = getArg("sql-out");

const fail = (message) => {
  console.error(`錯誤：${message}`);
  process.exit(1);
};

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail("請用 --email 指定有效的 Email");
const policyError = checkPasswordPolicy(password);
if (policyError) fail(policyError);
if (!isRole(role)) fail(`角色必須是 ${Object.keys(ROLES).join(" / ")}`);
if (name.length > 40) fail("名稱最多 40 字");

const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`;
const { hash, salt } = await hashPassword(password);
const sql = `INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
VALUES (${sqlString(email)}, ${sqlString(name)}, ${sqlString(role)}, ${sqlString(hash)}, ${sqlString(salt)}, ${mustChange ? 1 : 0}, 'active', 0, ${Date.now()});`;

if (args.includes("--sql-out")) {
  if (!sqlOut || sqlOut.startsWith("--")) fail("請在 --sql-out 後面指定輸出檔名");
  try {
    writeFileSync(sqlOut, `${sql}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    fail(error.code === "EEXIST" ? `檔案已存在，不會覆寫：${sqlOut}` : String(error));
  }
  console.log(`已寫入 ${sqlOut}（未執行任何資料庫指令）。檔案含密碼雜湊，執行完請刪除，不要 commit。`);
  process.exit(0);
}

try {
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "-c", "wrangler.local.toml", "--command", sql], {
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (error) {
  const output = `${error.stdout || ""}${error.stderr || ""}`;
  if (output.includes("UNIQUE")) fail(`此 Email 已存在：${email}`);
  if (output.includes("no such table")) fail("本機資料庫尚未建立，請先執行 npm run db:migrate:local");
  fail(output.trim() || String(error));
}

console.log(`已在本機資料庫建立管理員：${email}（${ROLES[role]}）${mustChange ? "，首次登入需變更密碼" : ""}`);
