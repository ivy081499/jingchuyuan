// Run after npm run db:migrate:local and npm run dev:full.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from 'playwright';
import { hashPassword, randomToken } from "../server/lib/password.js";
import { MODULE_GROUPS } from "../src/admin/modules.js";

const base = new URL(process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100");
assert(base.protocol === "http:" && ["127.0.0.1", "localhost"].includes(base.hostname),
  "只允許本機 Wrangler");
const email = "admin-scroll@example.test";
const password = randomToken();
const { hash, salt } = await hashPassword(password);
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const sql = `INSERT INTO admin_users
  (email,name,role,password_hash,password_salt,must_change_password,status,failed_count,created_at)
  VALUES (${quote(email)},'捲動測試','super_admin',${quote(hash)},${quote(salt)},0,'active',0,${Date.now()})
  ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,
  password_salt=excluded.password_salt,role=excluded.role,status='active',
  must_change_password=0,failed_count=0,locked_until=NULL;`;
try {
  execFileSync("node_modules/.bin/wrangler", ["d1", "execute", "DB", "--local",
    "-c", "wrangler.local.toml", "--command", sql], { stdio: "pipe" });
} catch {
  throw new Error("無法建立本機測試帳號，請確認本機 D1 已完成遷移");
}

const items = MODULE_GROUPS.flatMap(group => group.items.map(({ key, label }) => ({
  href: key === "dashboard" ? "#/" : "#/m/" + key, label,
})));
items.push({ href: "#/account", label: "變更密碼" });

async function check(page, mobile) {
  await page.route("**/*", route => new URL(route.request().url()).origin === base.origin
    ? route.continue() : route.abort());
  await page.goto(base.origin + "/admin/#/rescue");
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('button[type=submit]').click();
  const nav = page.locator("#admin-sidebar");
  await nav.waitFor({ state: "attached" });
  const toggle = page.locator(".menu-toggle");
  if (mobile) await nav.waitFor({ state: "hidden" });
  else await nav.waitFor({ state: "visible" });
  assert.equal(await nav.locator('a[href^="#/"]').count(), items.length);
  // Keep short views scrollable so browser clamping cannot hide a missing reset.
  await page.addStyleTag({ content: "main.content::after { content: ''; display: block; height: 150vh }" });
  for (const reducedMotion of ["reduce", "no-preference"]) {
    await page.emulateMedia({ reducedMotion });
    assert.equal(await page.locator("main.content").evaluate(el => getComputedStyle(el).scrollBehavior),
      reducedMotion === "reduce" ? "auto" : "smooth");
  }
  for (const { href, label } of items) {
    console.log(page.viewportSize().width, label);
    const main = page.locator("main.content");
    // visibility:hidden preserves layout. Seed the scroll offset before
    // opening so frame sampling also catches jumps during the transition.
    const bottom = await nav.evaluate(sidebar => {
      sidebar.scrollTop = sidebar.scrollHeight;
      return sidebar.scrollTop;
    });
    assert(bottom > 0);
    const depth = await main.evaluate(el => {
      el.scrollTo({ top: el.scrollHeight, behavior: "instant" });
      return el.scrollTop;
    });
    assert(depth > 0);
    assert.equal(await nav.evaluate(el => el.scrollTop), bottom);

    await main.evaluate(el => {
      const width = el.clientWidth;
      const sidebar = document.querySelector("#admin-sidebar");
      const left = sidebar.scrollTop;
      window.scrollFailures = [];
      function sample() {
        const root = document.scrollingElement;
        if (!el.isConnected || !el.clientHeight || el.clientWidth !== width ||
            sidebar.scrollTop !== left || root.scrollHeight > root.clientHeight || window.scrollY) {
          window.scrollFailures.push([el.clientHeight, el.clientWidth, sidebar.scrollTop, root.scrollHeight]);
        }
        window.scrollFrame = requestAnimationFrame(sample);
      }
      sample();
    });
    if (mobile) {
      await toggle.click();
      await nav.waitFor({ state: "visible" });
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      await page.waitForFunction(() => document.querySelector("#admin-sidebar").getBoundingClientRect().left === 0);
      assert.equal(await nav.evaluate(el => el.scrollTop), bottom);
      assert.equal(await main.evaluate(el => el.inert && getComputedStyle(el).overflowY === "hidden" && el.scrollTop), depth);
    }
    // Playwright click would scroll offscreen links into view before dispatch.
    const link = nav.locator(`a[href="${href}"]`);
    const fullyVisible = await link.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const box = el.closest("nav").getBoundingClientRect();
      return rect.top >= box.top && rect.bottom <= box.bottom;
    });
    if (fullyVisible) await link.click();
    else await link.evaluate(el => el.click());
    await page.waitForFunction(expected => {
      const heading = document.querySelector("main.content").querySelector("h1, h2");
      return heading && heading.textContent.trim() === expected && document.activeElement === heading;
    }, label, { timeout: 5000 });
    if (mobile) {
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      await nav.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.querySelector("#admin-sidebar").getBoundingClientRect().right <= 0);
    }
    await page.waitForFunction(() => document.querySelector("main.content").scrollTop === 0);
    const failures = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      cancelAnimationFrame(window.scrollFrame);
      return window.scrollFailures;
    });
    assert.deepEqual(failures, [], label);
    const state = await page.evaluate(() => {
      const heading = document.activeElement;
      const rect = heading.getBoundingClientRect();
      const offsets = [];
      for (let el = heading.parentElement; el; el = el.parentElement) offsets.push(el.scrollTop);
      return {
        visible: rect.top >= 0 && rect.bottom <= innerHeight &&
          heading.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
        offsets: [window.scrollY, ...offsets],
      };
    });
    assert(state.visible && state.offsets.every(y => y === 0), label + JSON.stringify(state));
  }
}

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, serviceWorkers: "block" });
    page.setDefaultTimeout(10000);
    try {
      await check(page, viewport.width === 390);
    } catch (error) {
      await mkdir("test-results", { recursive: true });
      await page.screenshot({ path: `test-results/admin-scroll-${viewport.width}.png` });
      console.error(error);
      process.exitCode = 1;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
