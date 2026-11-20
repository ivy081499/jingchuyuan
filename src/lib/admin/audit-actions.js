// Chinese labels for audit_log actions (spec M17). Shared by GET /api/admin/audit and the 操作紀錄 screen.
export const AUDIT_ACTIONS = {
  login_success: "登入成功",
  login_failed: "登入失敗",
  login_failed_locked: "登入失敗並鎖定帳號",
  login_locked: "帳號鎖定中嘗試登入",
  login_throttled: "登入嘗試過多被擋下",
  logout: "登出",
  password_changed: "變更密碼",
  password_change_failed: "變更密碼失敗",
  password_reset_requested: "申請重設密碼",
  password_reset: "重設密碼",
  draft_saved: "儲存草稿",
  published: "發布",
  redeployed: "重新部署",
  version_restored: "還原版本",
  media_uploaded: "上傳圖片",
  media_updated: "修改圖片資訊",
  media_trashed: "圖片移入回收區",
  media_restored: "從回收區還原圖片",
  media_purged: "永久刪除圖片",
  maintenance_run: "系統維護",
  system_settings_updated: "修改保存期限設定",
  content_exported: "匯出全站內容",
  content_imported: "匯入內容為草稿",
};

export const auditActionLabel = (action) => AUDIT_ACTIONS[action] || `其他操作（${action}）`;
