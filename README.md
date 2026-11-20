# 靜初苑網站

Astro 靜態網站，部署到 Cloudflare Pages。

## 常用指令

```bash
npm install
npm run dev
npm run build
```

本機開發網址：

```text
http://127.0.0.1:4321/
```

## Cloudflare Pages

Build 設定：

```text
Framework preset: Astro
Build command: npm run build
Build output directory: dist
Root directory: /
```

Environment variable：

```text
NODE_VERSION=22
RESEND_API_KEY=你的 Resend API Key
CONTACT_TO_EMAIL=jingchuyuan1413@gmail.com
CONTACT_FROM_EMAIL=Jingchuyuan <noreply@jingchuyuan.com>
PUBLIC_TURNSTILE_SITE_KEY=Cloudflare Turnstile site key
TURNSTILE_SECRET_KEY=Cloudflare Turnstile secret key
CONTACT_ALLOWED_ORIGINS=https://jingchuyuan-1zx.pages.dev,https://jingchuyuan.com
```

目前網站提供 LINE / Instagram 與聯絡表單。表單會先經過 Cloudflare Pages Function 的來源檢查、欄位長度限制、Turnstile 驗證與簡單頻率限制，再透過 Resend 從 `noreply@jingchuyuan.com` 寄到 `CONTACT_TO_EMAIL` 指定的信箱（後台「表單設定」有設定收件信箱時以後台為準），並在有綁定 D1 時寫入後台「詢問紀錄」。寫入紀錄失敗不影響寄信；細節見 `CLOUDFLARE_DEPLOY.md` 的「聯絡表單」。

`jingchuyuan.com` 必須先在 Resend 完成網域驗證，寄信功能才會成功。

`PUBLIC_TURNSTILE_SITE_KEY` 與 `TURNSTILE_SECRET_KEY` 必須一起設定後重新部署；只設定 secret 會讓前端沒有 Turnstile token，表單會送出失敗。

## 後台（/admin）

網站內容、圖片、聯絡表單紀錄與管理員帳號由 `/admin` 後台管理（Pages Functions＋D1＋R2）。規格見 `doc/admin-backend-plan.md`。

本機開發（只用本機 wrangler 的 D1／R2，不連正式環境）：

```bash
npm run db:migrate:local
npm run admin:create -- --email you@example.test --password '至少10字元的密碼'
npm run dev:full            # build 後在 http://127.0.0.1:3100 啟動，後台在 /admin/
npm run smoke:p1            # 另開終端機；p2a、p2b、p2c、p2d、p3a、p3b、p3c、p4a、p4b 同理
```

`npm run smoke:p4b` 會逐一呼叫每個 `/api/admin/*` 端點，確認匿名、客服、編輯者、超級管理員的權限都符合規格；新增端點沒有列入測試表時會失敗。

正式環境另需：D1 資料庫與 migrations、R2 bucket、Pages 綁定 `DB`／`MEDIA`、`DEPLOY_HOOK_URL`、`CF_ACCOUNT_ID`、`CF_PAGES_PROJECT`、`CF_API_TOKEN`（Pages Read 權限即可）、`ADMIN_BASE_URL`、`ADMIN_ALLOWED_ORIGINS`、build 用 `CONTENT_API_URL`（第一次部署先不設）。步驟、第一位超級管理員建立方式與上線測試清單見 `CLOUDFLARE_DEPLOY.md`「後台正式環境設定」，所有 `--remote` 指令由業主執行或經業主同意後執行。
