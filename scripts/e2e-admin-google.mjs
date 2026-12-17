// Dedicated local Wrangler D1 only. Run after db:migrate:local and dev:full.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { hashPassword, randomToken } from "../server/lib/password.js";

const origin = "http://127.0.0.1:3100";
const status = await fetch(origin + "/api/admin/auth/google/start?status", { redirect: "error" });
assert.equal((await status.json()).localFake, true, "只允許本機假授權");
const { hash, salt } = await hashPassword(randomToken());
const sql = `INSERT INTO admin_users
  (email,name,role,password_hash,password_salt,must_change_password,status,failed_count,created_at)
  VALUES ('google-admin@example.test','Google 測試','super_admin','${hash}','${salt}',0,'active',0,${Date.now()})
  ON CONFLICT(email) DO NOTHING`;
execFileSync("node_modules/.bin/wrangler", ["d1", "execute", "DB", "--local",
  "-c", "wrangler.local.toml", "--command", sql], { stdio: "pipe" });

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    for (const allowed of [true, false]) {
      const page = await browser.newPage({ viewport, serviceWorkers: "block", hasTouch: viewport.width === 390 });
      page.setDefaultTimeout(10000);
      try {
        await page.route("**/*", route => new URL(route.request().url()).origin === origin
          ? route.continue() : route.abort());
        await page.goto(origin + "/admin/");
        const button = page.getByRole("link", { name: "使用 Google 帳號登入" });
        await button.waitFor();
        assert((await button.boundingBox()).height >= 44);
        await (viewport.width === 390 ? button.tap() : button.click());
        await page.getByRole("link", { name: allowed ? "測試管理員" : "非管理員", exact: true }).click();
        if (allowed) {
          await page.locator("#admin-sidebar").waitFor({ state: "attached" });
          await page.reload();
          await page.locator("#admin-sidebar").waitFor({ state: "attached" });
        } else {
          await page.getByText("此 Google 帳號沒有後台權限", { exact: true }).waitFor();
          await page.locator("input[type=password]").waitFor();
        }
        const me = await page.request.get(origin + "/api/admin/me");
        assert.equal(me.status(), allowed ? 200 : 401);
        if (allowed) assert.equal((await me.json()).user.email, "google-admin@example.test");
      } catch (error) {
        await mkdir("test-results", { recursive: true });
        await page.screenshot({ path: `test-results/admin-google-${viewport.width}-${allowed}.png` });
        console.error(error);
        process.exitCode = 1;
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}
