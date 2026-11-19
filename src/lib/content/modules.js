// Draft modules (spec §5 content_drafts, M16). Each module is one D1 row whose
// `data` is an object holding exactly the listed top-level content keys.
// Shared by the drafts API and the admin UI.
export const CONTENT_MODULES = [
  { key: "site", label: "全站設定", contentKeys: ["site"], permission: "content.edit" },
  { key: "nav", label: "選單", contentKeys: ["nav", "footerNav"], permission: "content.edit" },
  { key: "pages", label: "頁面內容", contentKeys: ["pages"], permission: "content.edit" },
  { key: "custom_pages", label: "自訂頁面", contentKeys: ["customPages"], permission: "content.edit" },
  { key: "services", label: "服務項目", contentKeys: ["services"], permission: "content.edit" },
  { key: "faqs", label: "常見問題", contentKeys: ["faqs"], permission: "content.edit" },
  { key: "testimonials", label: "心得回饋", contentKeys: ["testimonials"], permission: "content.edit" },
  { key: "seo", label: "SEO 與轉址", contentKeys: ["seo", "redirects"], permission: "content.edit" },
  // Public form text belongs to M14 (super admin only).
  { key: "contact_form", label: "表單文字", contentKeys: ["contactForm"], permission: "form_settings.manage" },
];

export const findContentModule = (key) => CONTENT_MODULES.find((mod) => mod.key === key);

/** Module slice of a whole-site content object. */
export const moduleSlice = (mod, content) => Object.fromEntries(mod.contentKeys.map((key) => [key, content[key]]));
