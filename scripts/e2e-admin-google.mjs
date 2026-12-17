// Dedicated local Wrangler D1 only. Run after db:migrate:local and dev:full.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { hashPassword, randomToken } from "../server/lib/password.js";

const origin = "http://127.0.0.1:3100";
const status = await fetch(origin + "/api/admin/auth/google/start?status", { redirect: "error" });
assert.equal((await status.json()).localFake, true, "只允許本機假授權");
const password = randomToken();
const { hash, salt } = await hashPassword(password);
const sql = `INSERT INTO admin_users
  (email,name,role,password_hash,password_salt,must_change_password,status,failed_count,created_at)
  VALUES ('google-admin@example.test','Google 測試','super_admin','${hash}','${salt}',0,'active',0,${Date.now()}),
    ('legacy@example.test','一般角色','editor','${hash}','${salt}',0,'active',0,${Date.now()})
  ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash, password_salt=excluded.password_salt,
    role=excluded.role, status='active', must_change_password=0, failed_count=0, locked_until=NULL`;
execFileSync("node_modules/.bin/wrangler", ["d1", "execute", "DB", "--local",
  "-c", "wrangler.local.toml", "--command", sql], { stdio: "pipe" });

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const pages = [];
    let current;
    async function open(path = "") {
      const page = await browser.newPage({ viewport, serviceWorkers: "block", hasTouch: viewport.width === 390 });
      pages.push(page);
      current = page;
      page.setDefaultTimeout(10000);
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.goto(origin + "/admin/" + path);
      return page;
    }
    async function google(admin, allowed) {
      const page = await open();
      const button = page.getByRole("link", { name: "使用 Google 帳號登入" });
      await button.waitFor();
      assert.equal(await page.locator('input, a[href*="forgot"], a[href*="rescue"]').count(), 0);
      assert((await button.boundingBox()).height >= 44);
      await (viewport.width === 390 ? button.tap() : button.click());
      await page.getByRole("link", { name: admin ? "測試管理員" : "非管理員", exact: true }).click();
      if (allowed) {
        await page.locator("#admin-sidebar").waitFor({ state: "attached" });
        await page.reload();
        await page.locator("#admin-sidebar").waitFor({ state: "attached" });
      } else {
        await page.getByText("此 Google 帳號沒有後台權限", { exact: true }).waitFor();
      }
      const me = await page.request.get(origin + "/api/admin/me");
      assert.equal(me.status(), allowed ? 200 : 401);
      if (allowed) assert.equal((await me.json()).user.email, admin ? "google-admin@example.test" : "google-guest@example.test");
      return page;
    }
    try {
      const admin = await google(true, true);
      await google(false, false);
      current = admin;
      await admin.goto(origin + "/admin/#/m/users");
      await admin.getByRole("button", { name: "新增帳號" }).click();
      await admin.getByLabel("姓名").fill("名單測試");
      await admin.getByLabel("Google 信箱").fill("google-guest@example.test");
      await admin.getByRole("button", { name: "建立帳號" }).click();
      const row = admin.locator(".users-list li").filter({ hasText: "google-guest@example.test" });
      await row.waitFor();
      const guest = await google(false, true);
      current = admin;
      admin.once("dialog", dialog => dialog.accept());
      await row.getByRole("button", { name: "移除" }).click();
      await row.waitFor({ state: "detached" });
      assert.equal((await guest.request.get(origin + "/api/admin/me")).status(), 401);
      await google(false, false);
      for (const allowed of [true, false]) {
        const page = await open("#/rescue");
        await page.locator('input[type=email]').fill(allowed ? "google-admin@example.test" : "legacy@example.test");
        await page.locator('input[type=password]').fill(password);
        await page.locator('button[type=submit]').click();
        if (allowed) await page.locator("#admin-sidebar").waitFor({ state: "attached" });
        else await page.getByText("Email 或密碼錯誤", { exact: true }).waitFor();
        assert.equal((await page.request.get(origin + "/api/admin/me")).status(), allowed ? 200 : 401);
      }
    } catch (error) {
      await mkdir("test-results", { recursive: true });
      await current?.screenshot({ path: `test-results/admin-google-${viewport.width}.png` });
      throw error;
    } finally {
      for (const page of pages) await page.close();
    }
  }
} finally {
  await browser.close();
}
