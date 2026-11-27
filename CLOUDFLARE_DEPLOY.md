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

## 不影響線上網站的上線順序（必讀，動手前先看）

現況：`jingchuyuan.com` 的 Pages 專案在**業主朋友的 Cloudflare 帳號**下，接的是 `origin`（`anneliu078809-cell/jingchuyuan`）。

- **推到 `origin/main`（或在 GitHub 合併進 main）＝馬上重建正式網站。** 這個分支會換掉 `functions/`（含聯絡表單），還多了 D1／R2 相依。
- **推 `origin` 的任何其他分支，也會在正式專案產生一個公開的預覽部署**（用正式專案 Preview 環境的變數與綁定）。
- 所以測試期間**只推 `mine`**（`ivy081499/jingchuyuan`）；推 `origin` 任何分支都要先經業主同意。本機已設 `remote.pushDefault=mine`，`origin` 的推送網址已停用（要恢復：`git config --unset remote.origin.pushurl`）。

**新版聯絡表單的行為變了**：舊版（main）沒設 `TURNSTILE_SECRET_KEY` 時直接放行；新版在正式網址缺這把金鑰會**拒絕所有送出**，缺 `RESEND_API_KEY` 也會失敗。若正式專案其實沒設，合併當下聯絡表單就會全部送不出去。

### A. 帳號與授權（先談好再動）

| 項目 | 做法 |
|---|---|
| 正式站帳號持有人 | 業主朋友（Cloudflare 帳號擁有者）。D1、R2、Deploy Hook、API Token 都建在**這個帳號**，帳單也在這個帳號 |
| 操作者怎麼進去 | 請帳號持有人在 Cloudflare 帳號的 **Members（成員）** 邀請操作者的 Email，給能管理 Pages、D1、R2 的最小角色（角色名稱以 Cloudflare 當時提供的為準）。**不要共用朋友的 Google 登入** |
| API Token（`CF_API_TOKEN`） | 在正式帳號建立，只給 Account → Cloudflare Pages → Read，只限這個帳號 |
| 付費 | 若 §8 CPU 實測需要 Workers Paid（每月 5 美元起，以 Cloudflare 公告為準），由帳號持有人與業主決定、在該帳號購買 |
| 寄件網域 | `jingchuyuan.com` 的 DNS 與 Resend 網域驗證都在別人的帳號：測試期間**不要動** |

### B. 測試站（操作者自己的 Cloudflare 帳號，先在這裡驗收完）

1. 在自己的帳號用一個 Pages 專案接 `mine` repo（`ivy081499/jingchuyuan`），Build 設定同上。
   - 現況（2026-11-28 已建好）：專案 `jingchuyuan`（`https://jingchuyuan.pages.dev`），Production 分支 `worktree-admin-backend-plan`（舊 `main` 保留未動），D1 `jingchuyuan-staging`，已設 Deploy Hook、測試站自建 Turnstile、`CONTENT_API_TOKEN`、`CONTENT_API_URL`、`SITE_NOINDEX=1`；**尚未開通 R2**（媒體庫上傳無法使用）、**未設 `RESEND_API_KEY`**（不寄信）。
2. 依下方 §1–§6 在**自己的帳號**建 D1、R2、綁定、跑 migrations、建第一位超級管理員（`npx wrangler login` 登入的是自己的帳號）。
3. 自建 Turnstile widget（主機名稱填測試站的 `*.pages.dev` 網址），自建 Resend API Key；寄件者用 Resend 提供的測試寄件者（例如 `onboarding@resend.dev`）或自己的網域。**不要沿用正式站金鑰**：Turnstile 只認登記過的主機名稱，`jingchuyuan.com` 的寄件網域也驗證在別人帳號，沿用只會讓登入、忘記密碼、表單全部失敗。
4. 測試站的環境變數照 §4 的「測試站」欄填。**必設 `CONTACT_TO_EMAIL`＝自己的測試信箱**：D1 剛建好時「表單設定」還沒有收件人，表單會退回 `CONTACT_TO_EMAIL`，沒設就寄到程式內建的業主信箱。
5. 跑完 §8 的「測試站清單」（改內容、發布、還原都只在這裡做）。

### C. 合併前檢查（正式帳號，業主同意後才做）

- [ ] 在正式專案 Production 環境確認 `PUBLIC_TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`、`RESEND_API_KEY` **三個都已設定**（只看有沒有，不必看值）。缺任何一個先補上，否則合併後表單會壞。
- [ ] 正式帳號已建 D1、R2，Production 已綁 `DB`、`MEDIA`，migrations 已套用（§1–§3）。
- [ ] 已設 `CONTENT_API_TOKEN`、`DEPLOY_HOOK_URL`、`ADMIN_BASE_URL` 等（§4 正式站欄）；`CONTENT_API_URL` **先不要設**（§5）。
- [ ] 第一位超級管理員已寫入正式 D1（§6）。
- [ ] 測試站 §8 清單全部通過。
- [ ] 記下目前正式站最新一次部署（Pages 專案 → Deployments 最上面那筆 Production），出事時回退用。

### D. 合併與上線後馬上檢查

1. 在 GitHub 把分支合併進 `origin/main`（業主同意後）→ Pages 自動重建。網站內容仍來自 `content/seed.json`，訪客看到的頁面不變。
2. 部署完成後**馬上**在 `https://jingchuyuan.com` 跑 §8 的「正式站清單」（只做不改畫面的檢查），第一個先測聯絡表單。
3. 依 §5 設 `CONTENT_API_URL`，之後照 §7 做第一次發布。

### E. 出問題時回退

- Pages 專案 → **Deployments** → 找到合併前那筆 Production 部署 → 右側「⋯」→ **Rollback to this deployment**。網站與 Functions 會立刻回到舊版（不用等 build）。
- 回退不會刪 D1／R2 的資料表與檔案；舊版程式用不到它們，留著不影響。
- 回退後在測試站修好、重跑清單，再走一次 C、D。

## 後台正式環境設定（D1／R2／發布）

> 以下步驟測試站與正式站各做一次，順序見上方「不影響線上網站的上線順序」。`--remote` 指令會動到 `wrangler login` 登入的那個 Cloudflare 帳號：先在**自己的測試帳號**做；正式帳號**必須由帳號持有人執行，或在業主同意後由受邀成員執行**。開發代理不執行任何 `--remote`、部署或真實 API 呼叫。下文 `<…>` 都是代換用的佔位字，不是真實值。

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

| 名稱 | 類型 | 正式站（jingchuyuan.com） | 測試站（自己的帳號） | 用途 |
|---|---|---|---|---|
| `DEPLOY_HOOK_URL` | Secret | `<正式專案 Settings → Builds → Deploy hooks 的網址>` | `<測試專案自己的 Deploy Hook>` | 按「發布」後觸發重新 build |
| `CF_ACCOUNT_ID` | 文字 | `<正式帳號 ID>` | `<自己的帳號 ID>` | 查詢部署狀態 |
| `CF_PAGES_PROJECT` | 文字 | `<正式 Pages 專案名稱>` | `<測試專案名稱>` | 查詢部署狀態 |
| `CF_API_TOKEN` | Secret | `<正式帳號建立的 Token>` | `<自己帳號建立的 Token>` | 查詢部署狀態；**最小權限：Account → Cloudflare Pages → Read**，只限本帳號 |
| `ADMIN_BASE_URL` | 文字 | `https://jingchuyuan.com` | `https://<測試專案>.pages.dev` | 重設密碼／邀請信裡的連結網址 |
| `ADMIN_ALLOWED_ORIGINS` | 文字 | `https://jingchuyuan.com,https://<正式專案>.pages.dev` | `https://<測試專案>.pages.dev` | 後台寫入 API 允許的來源（逗號分隔；同網址本身一律允許） |
| `CONTENT_API_URL` | 文字（build 用） | `https://jingchuyuan.com/api/content` | `https://<測試專案>.pages.dev/api/content` | build 時讀已發布內容；**第一次部署先不要設**，見下方 |
| `CONTENT_API_TOKEN` | Secret（build 與 Functions 共用） | `<隨機長字串，例如 openssl rand -hex 32>` | `<另一組隨機字串>` | **必設**。`/api/content` 只回給帶 `Authorization: Bearer <token>` 的請求（build 會自動帶）；內容快照含隱藏電話、未同意刊登的心得、草稿頁，不可公開。未設定時正式網址一律回 401 |
| `ADMIN_FROM_EMAIL` | 文字（選填） | `<寄件者>` | `<自己的寄件者>` | 後台信件寄件者；未設時用 `CONTACT_FROM_EMAIL` |
| `CONTACT_TO_EMAIL` | 文字 | 沿用現值 | **必設：自己的測試信箱** | 「表單設定」還沒存收件人時的通知收件信箱 |
| `CONTACT_FROM_EMAIL`、`RESEND_API_KEY`、Turnstile 兩個 key | — | 沿用現值 | 自己建的（見上方 B-3） | 聯絡表單與後台信件、登入防護 |
| `SITE_NOINDEX` | 文字（build 用） | **不要設** | `1` | 設了 robots.txt 改為全站 Disallow、每頁加 `X-Robots-Tag: noindex`，避免測試站被搜尋引擎收成正式站的複本 |

**不要把正式站的 `DEPLOY_HOOK_URL`、`CONTENT_API_URL`、`ADMIN_BASE_URL` 填到測試站或正式專案的 Preview 環境**：在那裡按「發布」會重建正式網站、build 會讀正式內容，信件連結也會指到正式網址。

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

測試站：

1. 登入後台 → 任一內容模組改一個字並存草稿 → 「發布」。
2. 「發布」頁看到部署進行中，Pages 後台出現由 Deploy Hook 觸發的新 build。
3. build 完成後前台出現修改；「版本紀錄」出現第 1 版。

正式站（訪客看得到，不要改任何上線中的文字）：

1. 在「自訂頁面」新增一頁、維持**草稿**狀態（不上線）→ 「發布」。網站重建後訪客看到的頁面完全不變。
2. 確認 Pages 出現由 Deploy Hook 觸發的 build 且成功、「版本紀錄」出現第 1 版、前台頁面與發布前相同。
3. 之後刪除這個草稿自訂頁並存草稿（不必馬上發布；草稿頁本來就不上線，隨業主下一次發布一起清掉）。

### 8. 上線測試清單

**測試站清單**（自己的帳號；改內容、發布、還原只在這裡做）：

- [ ] 先確認 `CONTACT_TO_EMAIL` 與「表單設定」的收件信箱都是自己的測試信箱，`SITE_NOINDEX=1`，測試站 `/robots.txt` 是 `Disallow: /`。
- [ ] 登入（含 Turnstile）、登出；錯誤密碼 5 次會鎖 15 分鐘。
- [ ] **CPU 限制實測**：登入、變更密碼、重設密碼各做一次都成功（沒有出現 1102 錯誤／Worker exceeded CPU）。密碼雜湊用 PBKDF2 100,000 次，Workers 免費方案每次請求 CPU 約 10ms，本機測不出來；若超時請改用 Workers Paid 方案，**不要降低迭代次數**（付費由正式帳號持有人決定，見上方 A）。
- [ ] 不帶 token 讀 `https://<測試專案>.pages.dev/api/content` 回 401。
- [ ] 忘記密碼信收得到，連結可用一次。
- [ ] 帳號管理：新增一位編輯者（邀請信），對方設定密碼後可登入；停用後立即被登出。
- [ ] 編輯「服務項目」一筆並存草稿，發布後前台更新。
- [ ] 用 iPhone Safari 在「媒體庫」上傳一張照片（自動轉 JPEG／WebP、需填說明文字），放進頁面並發布，前台顯示正常。
- [ ] 「版本紀錄」還原上一版 → 再發布，前台回到舊內容。
- [ ] 前台聯絡表單送出一筆 → 測試信箱收到通知信、「詢問紀錄」出現該筆。
- [ ] 「表單設定」寄測試信，測試信箱收到。
- [ ] 以客服、編輯者帳號各登入一次，確認看不到無權限的功能。

**正式站清單**（`https://jingchuyuan.com`；合併後馬上做，只做不改畫面的檢查）：

- [ ] 聯絡表單送出一筆（內容註明「上線測試」）→ 業主信箱收到通知信、「詢問紀錄」出現該筆；送不出去就照上方 E 回退。
- [ ] 首頁、服務、聯絡等頁面與合併前相同。
- [ ] 後台登入、登出成功；CPU 限制實測（登入、變更密碼各一次）。
- [ ] 不帶 token 讀 `https://jingchuyuan.com/api/content` 回 401。
- [ ] `/robots.txt` 是 `Allow: /`（正式站沒有設 `SITE_NOINDEX`）。
- [ ] 第一次發布照 §7「正式站」做。
- [ ] 上線測試的詢問刪除、測試帳號停用。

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
