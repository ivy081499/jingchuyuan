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

## 後台正式環境設定（D1／R2／發布）

> 以下所有 `--remote` 指令都會動到正式 Cloudflare 帳號，**必須由業主執行，或在業主同意後執行**。開發代理不執行任何 `--remote`、部署或真實 API 呼叫。下文 `<…>` 都是代換用的佔位字，不是真實值。

### 1. 建立 D1 資料庫並套用 migrations

```bash
npx wrangler login
npx wrangler d1 create jingchuyuan
```

記下輸出的 `database_id`。複製一份設定檔（已列在 `.gitignore`，**不要 commit**，也不要命名為 `wrangler.toml`，避免 Pages 把它當正式設定）：

```bash
cp wrangler.local.toml wrangler.remote.toml
# 編輯 wrangler.remote.toml：database_name = "jingchuyuan"、database_id = "<剛才的 database_id>"
npx wrangler d1 migrations apply DB --remote -c wrangler.remote.toml
npx wrangler d1 migrations list DB --remote -c wrangler.remote.toml   # 確認全部已套用
```

之後新增 migration 時，同樣用 `migrations apply DB --remote -c wrangler.remote.toml` 套用（先部署前套用）。

### 2. 建立 R2 bucket

```bash
npx wrangler r2 bucket create jingchuyuan-media
```

圖片經 `/media/<key>` 由 Pages Function 讀出，bucket 不需要開公開存取。網站原有的 `public/images/` 圖片照舊隨網站部署，不必匯入；`npm run media:import-legacy` 只作用在本機。

### 3. Pages 綁定（Settings → Bindings，Production 與 Preview 分開設）

| 環境 | 類型 | 變數名稱 | 對象 |
|---|---|---|---|
| Production | D1 database | `DB` | `jingchuyuan` |
| Production | R2 bucket | `MEDIA` | `jingchuyuan-media` |
| Preview | D1 database | `DB` | `jingchuyuan-preview`（另建，只放測試資料） |
| Preview | R2 bucket | `MEDIA` | `jingchuyuan-media-preview`（另建） |

**Preview 不要綁正式的 D1／R2。** 每個分支的預覽部署都公開在 `*.pages.dev`，舊的預覽版本也會一直留著；綁正式資料庫等於讓未審查的分支程式碰到管理員帳號與詢問個資。若一定要在預覽環境用正式資料，先用 Cloudflare Access 把預覽網址保護起來。測試資源建立方式同上（`wrangler d1 create jingchuyuan-preview`、`wrangler r2 bucket create jingchuyuan-media-preview`，並套用 migrations）。

### 4. 後台需要的環境變數（Settings → Variables and Secrets）

| 名稱 | 類型 | 值（佔位） | 用途 |
|---|---|---|---|
| `DEPLOY_HOOK_URL` | Secret | `<Pages → Settings → Builds → Deploy hooks 建立的網址>` | 按「發布」後觸發重新 build |
| `CF_ACCOUNT_ID` | 文字 | `<帳號 ID>` | 查詢部署狀態 |
| `CF_PAGES_PROJECT` | 文字 | `<Pages 專案名稱>` | 查詢部署狀態 |
| `CF_API_TOKEN` | Secret | `<API Token>` | 查詢部署狀態；**最小權限：Account → Cloudflare Pages → Read**，只限本帳號 |
| `ADMIN_BASE_URL` | 文字 | `https://<正式網域>` | 重設密碼／邀請信裡的連結網址 |
| `ADMIN_ALLOWED_ORIGINS` | 文字 | `https://<正式網域>,https://<專案>.pages.dev` | 後台寫入 API 允許的來源（逗號分隔；同網址本身一律允許） |
| `CONTENT_API_URL` | 文字（build 用） | `https://<正式網域>/api/content` | build 時讀已發布內容；**第一次部署先不要設**，見下方 |
| `CONTENT_API_TOKEN` | Secret（build 與 Functions 共用） | `<隨機長字串，例如 openssl rand -hex 32>` | **必設**。`/api/content` 只回給帶 `Authorization: Bearer <token>` 的請求（build 會自動帶）；內容快照含隱藏電話、未同意刊登的心得、草稿頁，不可公開。未設定時正式網址一律回 401 |
| `ADMIN_FROM_EMAIL` | 文字（選填） | `<寄件者>` | 後台信件寄件者；未設時用 `CONTACT_FROM_EMAIL` |

`RESEND_API_KEY`、Turnstile 兩個 key 沿用聯絡表單的設定，後台登入／忘記密碼也會用到，**正式與預覽環境都必設**：沒設 `TURNSTILE_SECRET_KEY` 時，非本機的登入、忘記密碼與聯絡表單一律被拒（不會默默關掉機器人防護）；沒設 `RESEND_API_KEY` 時信件一律視為寄送失敗，信件內容（含重設連結）不會寫進日誌。`CF_ACCOUNT_ID`、`CF_PAGES_PROJECT`、`CF_API_TOKEN` 三個要一起設；少任何一個時後台只顯示「已通知部署」，不查實際狀態，也不鎖發布按鈕（部署結果要到 Cloudflare 控制台確認）。建議三個都設，後台才看得到部署失敗並提示重試。

### 5. build 順序注意（第一次部署）

build 時 `src/lib/content/load.js` 依序決定內容來源：

- 有 `CONTENT_API_URL` → 抓該網址；抓不到、非 200 或內容不合 schema **直接讓 build 失敗**（Pages 會保留上一版網站，這是刻意設計）。
- 沒有 `CONTENT_API_URL` → 讀 repo 內的 `content/seed.json`（初始內容）。

它**不會**在 API 失敗時自動改用 seed。第一次部署時 `/api/content` 還不存在，所以：

1. 先**不設** `CONTENT_API_URL` 部署一次 → 網站用 seed 內容建出，`/api/content` 與後台同時上線。
2. 確認 `curl -H "Authorization: Bearer <CONTENT_API_TOKEN>" https://<正式網域>/api/content` 回 200（還沒發布過時會回 seed 內容，`version` 為 `null`）；不帶 token 應回 401。
3. 再設定 `CONTENT_API_URL`，之後每次 build 都讀已發布內容。

### 6. 建立第一位超級管理員（正式 D1）

`npm run admin:create` 只會寫本機資料庫；正式環境用 `--sql-out` 只產生 SQL 檔，由業主執行：

```bash
ADMIN_PASSWORD='<至少10字元的臨時密碼>' npm run admin:create -- --email <業主Email> --name <姓名> --role super_admin --must-change --sql-out first-admin.sql
npx wrangler d1 execute DB --remote -c wrangler.remote.toml --file=first-admin.sql
rm first-admin.sql
```

用該 Email 與臨時密碼登入 `https://<正式網域>/admin/`，系統會要求先改密碼。其他管理員之後在後台「帳號管理」新增（寄邀請信或產生臨時密碼）。

### 7. 第一次發布

1. 登入後台 → 任一內容模組改一個字並存草稿 → 「發布」。
2. 「發布」頁看到部署進行中，Pages 後台出現由 Deploy Hook 觸發的新 build。
3. build 完成後前台出現修改；「版本紀錄」出現第 1 版。

### 8. 上線測試清單（預覽網址或正式網址各跑一次）

- [ ] 登入（含 Turnstile）、登出；錯誤密碼 5 次會鎖 15 分鐘。
- [ ] **CPU 限制實測**：登入、變更密碼、重設密碼各做一次都成功（沒有出現 1102 錯誤／Worker exceeded CPU）。密碼雜湊用 PBKDF2 100,000 次，Workers 免費方案每次請求 CPU 約 10ms，本機測不出來；若超時請改用 Workers Paid 方案，**不要降低迭代次數**。
- [ ] 不帶 token 讀 `https://<正式網域>/api/content` 回 401。
- [ ] 忘記密碼信收得到，連結可用一次。
- [ ] 帳號管理：新增一位編輯者（邀請信），對方設定密碼後可登入；停用後立即被登出。
- [ ] 編輯「服務項目」一筆並存草稿，發布後前台更新。
- [ ] 用 iPhone Safari 在「媒體庫」上傳一張照片（自動轉 JPEG／WebP、需填說明文字），放進頁面並發布，前台顯示正常。
- [ ] 「版本紀錄」還原上一版 → 再發布，前台回到舊內容。
- [ ] 前台聯絡表單送出一筆 → 通知信收到、「詢問紀錄」出現該筆。
- [ ] 「表單設定」寄測試信，收件信箱收到。
- [ ] 以客服、編輯者帳號各登入一次，確認看不到無權限的功能。
- [ ] 測試帳號與測試詢問清除（帳號停用即可）。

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
