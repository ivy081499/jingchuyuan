// Shared bits for the publish / versions screens and the "unpublished" badge (spec M16).
export const DEPLOY_STATUS_LABELS = {
  "in-progress": "部署中",
  triggered: "已通知部署（結果請到 Cloudflare 控制台確認）",
  success: "部署成功",
  failure: "部署失敗",
  "skipped-local": "未部署（本機環境）",
  "hook-failed": "通知部署失敗",
  unknown: "狀態不明",
  pending: "等待中",
};

// The latest version certainly did not go online; anyone who may publish can retry the deploy.
export const DEPLOY_FAILED_STATUSES = ["hook-failed", "failure"];
export const deployFailed = (version) => Boolean(version && DEPLOY_FAILED_STATUSES.includes(version.deployStatus));

export const deployStatusLabel = (status) => DEPLOY_STATUS_LABELS[status] || status || "";

export const formatDateTime = (ms) =>
  ms
    ? new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms)
    : "";

// Fired after anything that can change the unpublished count (draft saved, published, restored).
export const DRAFTS_CHANGED_EVENT = "admin:drafts-changed";
export const notifyDraftsChanged = () => window.dispatchEvent(new Event(DRAFTS_CHANGED_EVENT));
