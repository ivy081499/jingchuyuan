// Field-level differences between drafts and the published version (spec M16 差異檢視).
// Lists of objects with an `id` are matched by id (added / removed / changed / order); other values are
// compared as a whole. Each change has a readable Chinese location built from the labels below.
import { canonicalJson } from "./content.js";
import { CONTENT_MODULES } from "../../src/lib/content/modules.js";

const TOP_LABELS = {
  site: "全站設定",
  nav: "選單",
  footerNav: "頁尾選單",
  pages: "頁面內容",
  customPages: "自訂頁面",
  services: "服務項目",
  faqs: "常見問題",
  testimonials: "心得回饋",
  seo: "SEO",
  redirects: "轉址",
  contactForm: "表單文字",
};
const PAGE_LABELS = { home: "首頁", service: "服務方案", about: "關於", faq: "常見問題", contact: "聯絡", notFound: "404 頁" };
const FIELD_LABELS = {
  brandName: "品牌名稱",
  brandNameEn: "英文名稱",
  alternateName: "別名",
  siteUrl: "網址",
  footerTagline: "頁尾標語",
  copyright: "版權文字",
  email: "Email",
  phone: "電話",
  lineId: "LINE",
  instagram: "Instagram",
  socialLinks: "社群連結",
  areaServed: "服務地區",
  defaultSeo: "預設 SEO",
  value: "內容",
  show: "顯示",
  title: "標題",
  description: "說明",
  image: "圖片",
  imageAlt: "圖片說明",
  label: "文字",
  visible: "顯示",
  hero: "主視覺",
  src: "圖片",
  alt: "替代文字",
  eyebrow: "小標",
  lead: "引言",
  primaryButton: "主要按鈕",
  secondaryButton: "次要按鈕",
  href: "連結",
  intro: "介紹",
  body: "內文",
  items: "項目",
  audience: "適合對象",
  cards: "卡片",
  flow: "流程",
  steps: "步驟",
  feedback: "心得區",
  service: "服務",
  list: "列表",
  booking: "預約",
  about: "關於",
  paragraphs: "段落",
  faq: "常見問題",
  contact: "聯絡",
  form: "表單",
  name: "名稱",
  price: "價格",
  published: "上架",
  showInForm: "表單選項",
  archived: "封存",
  question: "問題",
  answer: "回答",
  date: "日期",
  consent: "同意公開",
  noindex: "不讓搜尋引擎收錄",
  slug: "網址",
  status: "狀態",
  blocks: "區塊",
  heading: "標題",
  type: "類型",
  seo: "SEO",
  from: "來源網址",
  to: "目標網址",
  placeholder: "提示文字",
  maxLength: "字數上限",
  options: "選項",
  message: "訊息",
  required: "必填",
  submitLabel: "送出按鈕文字",
  offlineMessage: "連線失敗提示",
  kind: "類型",
  page: "頁面",
  imageSide: "圖片位置",
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isIdList = (v) => Array.isArray(v) && v.length > 0 && v.every((item) => isObject(item) && typeof item.id === "string");
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const itemName = (item) => String(item.title || item.name || item.question || item.label || item.heading || item.from || item.id).slice(0, 40);

function fieldLabel(key, parentKey) {
  if ((parentKey === "pages" || parentKey === "seo") && PAGE_LABELS[key]) return PAGE_LABELS[key];
  return FIELD_LABELS[key] || key;
}

/** Short readable text for a value (old / new column). */
export function displayValue(value) {
  if (value === undefined || value === null || value === "") return "（空白）";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "string") return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) return displayValue(value.join("\n"));
  if (Array.isArray(value)) return `${value.length} 項`;
  if (isObject(value) && (value.title || value.name || value.question || value.label || value.from)) return itemName(value);
  const text = JSON.stringify(value);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

function walk(before, after, path, labels, out) {
  if (same(before, after)) return;
  const parentKey = path[path.length - 1];
  if (isObject(before) && isObject(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      walk(before[key], after[key], [...path, key], [...labels, fieldLabel(key, parentKey)], out);
    }
    return;
  }
  if ((isIdList(before) || before?.length === 0) && (isIdList(after) || after?.length === 0) && (isIdList(before) || isIdList(after))) {
    const oldById = new Map(before.map((item) => [item.id, item]));
    const newById = new Map(after.map((item) => [item.id, item]));
    for (const item of after) {
      const old = oldById.get(item.id);
      const label = [...labels, `「${itemName(item)}」`];
      if (!old) out.push({ path: [...path, item.id].join("."), label: label.join(" › "), kind: "added", old: "", new: displayValue(item) });
      else walk(old, item, [...path, item.id], label, out);
    }
    for (const item of before) {
      if (!newById.has(item.id)) {
        out.push({ path: [...path, item.id].join("."), label: [...labels, `「${itemName(item)}」`].join(" › "), kind: "removed", old: displayValue(item), new: "" });
      }
    }
    const oldOrder = before.filter((item) => newById.has(item.id)).map((item) => item.id);
    const newOrder = after.filter((item) => oldById.has(item.id)).map((item) => item.id);
    if (oldOrder.join("\n") !== newOrder.join("\n")) {
      const names = (list, byId) => list.map((id) => itemName(byId.get(id))).join("、");
      out.push({ path: path.join("."), label: [...labels, "順序"].join(" › "), kind: "order", old: names(oldOrder, oldById), new: names(newOrder, newById) });
    }
    return;
  }
  out.push({ path: path.join("."), label: labels.join(" › "), kind: "changed", old: displayValue(before), new: displayValue(after) });
}

/**
 * @param {object} published whole-site content (normalized)
 * @param {Map<string, { data: object }>} drafts
 * @returns {{ module: string, moduleLabel: string, changes: { path, label, kind, old, new }[] }[]} only modules with changes
 */
export function diffDrafts(published, drafts) {
  const result = [];
  for (const mod of CONTENT_MODULES) {
    const data = drafts.get(mod.key)?.data ?? {};
    const changes = [];
    for (const key of mod.contentKeys) walk(published[key], data[key], [key], [TOP_LABELS[key] || key], changes);
    if (changes.length) result.push({ module: mod.key, moduleLabel: mod.label, changes });
  }
  return result;
}
