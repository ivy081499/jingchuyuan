# Cloudflare Pages 部署設定

這個專案是 Astro 靜態網站，部署到 Cloudflare Pages。

## Pages 設定

Cloudflare 後台請選：

```text
Workers & Pages
Create application
Pages
Import an existing Git repository
```

Build 設定：

```text
Framework preset: Astro
Build command: npm run build
Build output directory: dist
Root directory: /
```

Environment variables：

```text
NODE_VERSION=22
RESEND_API_KEY=你的 Resend API Key
CONTACT_TO_EMAIL=jingchuyuan1413@gmail.com
CONTACT_FROM_EMAIL=Jingchuyuan <noreply@jingchuyuan.com>
PUBLIC_TURNSTILE_SITE_KEY=Cloudflare Turnstile site key
TURNSTILE_SECRET_KEY=Cloudflare Turnstile secret key
CONTACT_ALLOWED_ORIGINS=https://jingchuyuan-1zx.pages.dev,https://jingchuyuan.com
```

## 本機驗證

```bash
npm install
npm run build
npm run dev
```

本機網址：

```text
http://127.0.0.1:4321/
```

## 聯絡表單

目前網站提供 LINE / Instagram 與聯絡表單。

表單欄位：

- 姓名或暱稱
- 聯絡方式
- 聯絡資料
- 想聊的方向

表單送出後會送到 `/api/contact`，由 Cloudflare Pages Function 透過 Resend 寄送到指定 Email 信箱；有綁定 D1（`DB`）時，同時寫入後台「詢問紀錄」。

- 寄信是主要路徑：寫入詢問紀錄失敗不影響寄信，也不改變訪客看到的結果。
- 寄信失敗但紀錄已寫入：訪客仍看到成功訊息，紀錄標示「未寄出通知信」，請到後台查看。兩者都失敗才回錯誤。
- 「想詢問的服務」只接受最新已發布內容中上架且出現在表單的服務，加上固定選項「還不確定，想先詢問」；讀不到內容時只檢查長度（40 字）。
- 欄位字數上限與「想聊的方向」是否必填以「已發布內容」為準（後台「表單設定」編輯，發布後網站表單與檢查同時更新）。
- 收件信箱、通知信主旨、成功／失敗訊息在後台「表單設定」修改，儲存後立即生效；有設定收件信箱時取代 `CONTACT_TO_EMAIL`。
- 讀不到資料庫或設定時，一律沿用程式內預設值（上方各項目前的值），表單不會停擺。

本機測試（只在 `localhost`／`127.0.0.1`）：`npm run dev:functions` 會加上 `LOCAL_FAKE_MAIL=1`，此時不需要 `RESEND_API_KEY`，通知信只印在終端機、不會真的寄出；冒煙測試另用 `X-Local-Fault` 標頭模擬資料庫或寄信失敗。正式環境不要設定 `LOCAL_FAKE_MAIL`（即使誤設，非本機網址也不會生效）。

Cloudflare 需要設定：

- `RESEND_API_KEY`：Resend 後台產生的 API Key。
- `CONTACT_TO_EMAIL`：收件信箱，目前是 `jingchuyuan1413@gmail.com`。
- `CONTACT_FROM_EMAIL`：寄件信箱，正式值為 `Jingchuyuan <noreply@jingchuyuan.com>`。`jingchuyuan.com` 必須先在 Resend 完成網域驗證。
- `PUBLIC_TURNSTILE_SITE_KEY`：Cloudflare Turnstile widget 的 site key。這是前端可公開值。
- `TURNSTILE_SECRET_KEY`：Cloudflare Turnstile widget 的 secret key。請用 Secret 類型保存。
- `CONTACT_ALLOWED_ORIGINS`：允許送出表單的網址，逗號分隔。未設定時會允許目前部署網址本身。

`PUBLIC_TURNSTILE_SITE_KEY` 與 `TURNSTILE_SECRET_KEY` 必須一起設定後重新部署。若只設定 `TURNSTILE_SECRET_KEY`，前端不會產生 Turnstile token，後端 log 會出現 `missing-turnstile-token`，表單會送出失敗。

正式上線建議在 Cloudflare WAF 另外加一條 rate limiting rule：限制 `/api/contact` 每個 IP 每 10 分鐘最多 3 到 5 次。
