# Ivy 的 Google 登入設定

只設定靜初苑測試站。這個流程使用免費的 Google 基本登入，不需綁付款方式或開通試用。若看到付款提示，先停下來確認選的服務。保留原本帳密登入。

## Google Cloud

1. 登入 [Google Cloud 控制台](https://console.cloud.google.com/)，選取或建立測試專案。搜尋 Google Auth Platform，第一次使用按「開始使用」。
2. 在品牌資訊填「靜初苑後台測試」、支援信箱及開發人員聯絡信箱。目標對象選「外部」，完成後確認發布狀態為「測試中」，不要發布。
3. 在「目標對象」的「測試使用者」按新增，加入要測的 Google 信箱並儲存。要成功登入，這個信箱也必須已經是後台啟用的管理員。資料存取範圍只需 openid 和 email。
4. 在「用戶端」按「建立用戶端」，應用程式類型選「網頁應用程式」。在「已授權的重新導向 URI」逐筆加入以下兩行，結尾不要再加斜線。

   - `https://jingchuyuan.pages.dev/api/admin/auth/google/callback`
   - `http://127.0.0.1:3100/api/admin/auth/google/callback`

5. 建立後立即將用戶端 ID 和密鑰保存於自己的密碼管理器。不要貼進對話、截圖或交給他人。本機自動測試使用模擬登入，無需填入這組密鑰。

參考 [Google 同意畫面設定](https://developers.google.com/workspace/guides/configure-oauth-consent)、[Google 登入流程](https://developers.google.com/identity/openid-connect/openid-connect)及[按鈕規範](https://developers.google.com/identity/branding-guidelines)。

## Cloudflare Pages

1. 進入 Workers & Pages，選測試專案 **jingchuyuan**。確認網址為 jingchuyuan.pages.dev，避開正式網站專案。
2. 在「設定」的「變數與密鑰／環境變數」選對應上述固定網址的環境（測試專案內的 Production）。加入文字變數 `GOOGLE_CLIENT_ID`，值填用戶端 ID。再加入 `GOOGLE_CLIENT_SECRET`，類型選 Secret 或按「加密」，值填用戶端密鑰，儲存。不要加入 LOCAL_FAKE_GOOGLE。
3. 待獲准重新部署測試站後，到 /admin/ 用測試帳號登入。按鈕沒出現先核對兩項設定與部署版本。若出現 redirect_uri_mismatch，逐字核對網址。要停用可移除兩項變數後重新部署，原帳密仍有效。

參考 [Cloudflare Pages 設定說明](https://developers.cloudflare.com/pages/functions/bindings/)。

## 本機交接

在可拋棄的本機測試庫執行 npm run db:migrate:local、npm run dev:full，另一終端執行 npm run e2e:admin-google。腳本會新增合成管理員，限定 127.0.0.1:3100，確認假授權啟用才開始。驗收 1440 與 390 寬的成功、重新整理及拒絕流程。獨立驗證可跑 npm run test:admin-google。
