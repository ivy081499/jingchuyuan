// Sidebar entries (spec §7). `permission` decides visibility only; the API enforces access.
export const MODULE_GROUPS = [
  {
    label: "總覽",
    items: [{ key: "dashboard", label: "儀表板", permission: "dashboard.view" }],
  },
  {
    label: "網站內容",
    items: [
      { key: "site", label: "全站設定", permission: "content.edit" },
      { key: "nav", label: "選單", permission: "content.edit" },
      { key: "pages", label: "頁面內容", permission: "content.edit" },
      { key: "custom-pages", label: "自訂頁面", permission: "content.edit" },
      { key: "services", label: "服務項目", permission: "content.edit" },
      { key: "faqs", label: "常見問題", permission: "content.edit" },
      { key: "testimonials", label: "心得回饋", permission: "content.edit" },
      { key: "media", label: "媒體庫", permission: "media.view" },
      { key: "seo", label: "SEO 與轉址", permission: "content.edit" },
      { key: "publish", label: "發布", permission: "publish" },
      { key: "versions", label: "版本紀錄", permission: "publish" },
    ],
  },
  {
    label: "客戶詢問",
    items: [
      { key: "inquiries", label: "詢問紀錄", permission: "inquiries.view" },
      { key: "form-settings", label: "表單設定", permission: "form_settings.manage" },
    ],
  },
  {
    label: "系統",
    items: [
      { key: "users", label: "帳號管理", permission: "users.manage" },
      { key: "audit", label: "操作紀錄", permission: "audit.view" },
      { key: "system", label: "系統維護", permission: "system.manage" },
    ],
  },
];

export const findModule = (key) => MODULE_GROUPS.flatMap((group) => group.items).find((item) => item.key === key);
