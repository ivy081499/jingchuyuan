// Whole-site content schema (spec §4 M05–M13).
// Plain JS + zod so it can be imported by Astro (build), Pages Functions (API)
// and the admin SPA alike. Text is plain text; "\n" is a line break.
import { z } from "zod";
import { isImageReference, mediaKeyFromUrl } from "./media.js";

// Chinese (Taiwan) default error messages for every schema below.
z.config(z.locales.zhTW());

export const FIXED_PAGES = /** @type {const} */ ({
  home: "/",
  service: "/service/",
  about: "/about/",
  faq: "/faq/",
  contact: "/contact/",
});
export const FIXED_PAGE_KEYS = /** @type {(keyof typeof FIXED_PAGES)[]} */ (Object.keys(FIXED_PAGES));
export const RESERVED_SLUGS = ["admin", "api", "media", "images", "_astro", "404", ...Object.keys(FIXED_PAGES)];
export const CUSTOM_PAGE_STATUSES = ["draft", "published", "archived"];

const text = (max) => z.string().max(max);
const requiredText = (max) => z.string().trim().min(1).max(max);
// Required list entry (bullet / paragraph); checked without trimming the stored value.
const listText = (max) => z.string().max(max).refine((v) => v.trim().length > 0, "請填寫內容，或移除這一項");
const itemId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "id 只能用小寫英數與 -");

// Site-internal path ("/..." but not "//") or https URL.
const href = z
  .string()
  .max(500)
  .refine((v) => (v.startsWith("/") && !v.startsWith("//")) || /^https:\/\/[^\s]+$/.test(v), "連結需為站內路徑或 https 網址");
const httpsUrl = z.string().max(500).regex(/^https:\/\/[^\s]+$/, "網址須為 https");
// Image reference: legacy static file "/images/..." or media library item "/media/<key>" (M12).
const imagePath = z.string().max(300).refine(isImageReference, "圖片需從媒體庫選擇（或沿用原有 /images/ 圖片）");

export const imageSchema = z.object({
  src: imagePath,
  alt: requiredText(120),
  // Placeholder text shown while the image is missing / loading.
  label: text(40),
});

export const buttonSchema = z.object({
  label: requiredText(20),
  href,
});

const section = (shape) => z.object({ visible: z.boolean(), ...shape });

export const seoEntrySchema = z.object({
  // Empty title = brand name only.
  title: text(60),
  description: text(300),
  image: imagePath.optional(),
  noindex: z.boolean().default(false),
});

// M05
export const siteSchema = z.object({
  brandName: requiredText(20),
  brandNameEn: text(40),
  alternateName: text(40),
  siteUrl: httpsUrl,
  footerTagline: text(60),
  // "{year}" is replaced with the current year at build time.
  copyright: text(60),
  email: z.object({ value: z.string().email().max(120), show: z.boolean() }),
  phone: z.object({ value: z.string().regex(/^[0-9+\-() ]{0,20}$/), show: z.boolean() }),
  lineId: z.string().regex(/^@?[A-Za-z0-9._-]{1,40}$/),
  instagram: z.string().regex(/^[A-Za-z0-9._]{1,30}$/),
  socialLinks: z.array(z.object({ id: itemId, name: requiredText(20), url: httpsUrl })),
  areaServed: text(40),
  defaultSeo: z.object({
    description: text(300),
    image: imagePath,
    imageAlt: text(120),
  }),
});

// M06
export const navItemSchema = z.discriminatedUnion("kind", [
  z.object({ id: itemId, kind: z.literal("page"), page: z.enum(FIXED_PAGE_KEYS), label: requiredText(20), visible: z.boolean() }),
  z.object({ id: itemId, kind: z.literal("custom"), slug: z.string(), label: requiredText(20), visible: z.boolean() }),
  z.object({ id: itemId, kind: z.literal("url"), url: href, label: requiredText(20), visible: z.boolean() }),
]);

// M07
const cardSchema = z.object({ id: itemId, title: requiredText(40), body: text(300) });
// Upper bounds for repeatable items on fixed pages (keep layouts sane).
export const PAGE_LIST_LIMITS = { items: 12, cards: 12, steps: 12, paragraphs: 30 };
const bullets = z.array(listText(200)).max(PAGE_LIST_LIMITS.items);
const cards = z.array(cardSchema).max(PAGE_LIST_LIMITS.cards);

export const pagesSchema = z.object({
  home: z.object({
    hero: section({
      image: imageSchema,
      eyebrow: text(40),
      title: requiredText(80),
      lead: text(400),
      primaryButton: buttonSchema,
      secondaryButton: buttonSchema.nullable(),
    }),
    intro: section({
      eyebrow: text(40),
      title: requiredText(80),
      body: text(600),
      items: bullets,
      image: imageSchema,
    }),
    audience: section({
      eyebrow: text(40),
      title: requiredText(80),
      lead: text(400),
      cards,
    }),
    flow: section({
      eyebrow: text(40),
      title: requiredText(80),
      steps: z.array(cardSchema).max(PAGE_LIST_LIMITS.steps),
    }),
    // Content comes from `testimonials` (M11).
    feedback: section({
      eyebrow: text(40),
      title: requiredText(80),
      image: imageSchema,
    }),
  }),
  service: z.object({
    intro: section({
      eyebrow: text(40),
      title: requiredText(80),
      lead: text(400),
      image: imageSchema,
      primaryButton: buttonSchema,
      secondaryButton: buttonSchema.nullable(),
    }),
    // Content comes from `services` (M09).
    list: section({ eyebrow: text(40), title: requiredText(80) }),
    booking: section({ eyebrow: text(40), title: requiredText(80), items: bullets }),
  }),
  about: z.object({
    body: section({
      eyebrow: text(40),
      title: requiredText(80),
      paragraphs: z.array(listText(1000)).max(PAGE_LIST_LIMITS.paragraphs),
      image: imageSchema,
    }),
  }),
  faq: z.object({
    // Content comes from `faqs` (M10).
    intro: section({ title: requiredText(80), lead: text(400) }),
  }),
  contact: z.object({
    intro: section({
      eyebrow: text(40),
      title: requiredText(80),
      lead: text(600),
      image: imageSchema,
      lineButtonLabel: requiredText(20),
      instagramButtonLabel: requiredText(20),
      // Optional full URL for the Instagram button; defaults to the profile URL from site settings.
      instagramUrl: httpsUrl.optional(),
    }),
    form: section({ eyebrow: text(40), title: requiredText(80), description: text(400) }),
  }),
  // 404 page; missing = NOT_FOUND_DEFAULT.
  notFound: z
    .object({ title: requiredText(80), description: text(400), backLabel: requiredText(20) })
    .optional(),
});

export const NOT_FOUND_DEFAULT = Object.freeze({
  title: "找不到這個頁面",
  description: "這個網址可能已經更改或不存在，請回到首頁重新瀏覽。",
  backLabel: "回到首頁",
});

// M08
export const CUSTOM_PAGE_LIMITS = { blocks: 30, cards: 12, items: 12, qa: 30, buttons: 4 };
export const CUSTOM_BLOCK_TYPES = ["text", "imageText", "cards", "list", "qa", "buttons", "image"];
export const CUSTOM_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const blockBase = { id: itemId, visible: z.boolean() };
export const customBlockSchema = z.discriminatedUnion("type", [
  z.object({ ...blockBase, type: z.literal("text"), heading: text(80), body: text(3000) }),
  z.object({ ...blockBase, type: z.literal("imageText"), heading: text(80), body: text(3000), image: imageSchema, imageSide: z.enum(["left", "right"]) }),
  z.object({ ...blockBase, type: z.literal("cards"), heading: text(80), cards: z.array(cardSchema).max(CUSTOM_PAGE_LIMITS.cards) }),
  z.object({ ...blockBase, type: z.literal("list"), heading: text(80), items: z.array(listText(200)).max(CUSTOM_PAGE_LIMITS.items) }),
  z.object({
    ...blockBase,
    type: z.literal("qa"),
    heading: text(80),
    items: z.array(z.object({ id: itemId, question: requiredText(60), answer: requiredText(500) })).max(CUSTOM_PAGE_LIMITS.qa),
  }),
  z.object({ ...blockBase, type: z.literal("buttons"), buttons: z.array(buttonSchema).max(CUSTOM_PAGE_LIMITS.buttons) }),
  z.object({ ...blockBase, type: z.literal("image"), image: imageSchema }),
]);

export const customPageSchema = z.object({
  id: itemId,
  title: requiredText(40),
  slug: z.string().max(60).regex(CUSTOM_SLUG_PATTERN, "網址代稱只能用小寫英文、數字與 -（不能以 - 開頭或結尾）"),
  status: z.enum(CUSTOM_PAGE_STATUSES),
  blocks: z.array(customBlockSchema).max(CUSTOM_PAGE_LIMITS.blocks),
  seo: seoEntrySchema,
});

// M09
export const serviceSchema = z.object({
  id: itemId,
  name: requiredText(20),
  price: text(40),
  description: requiredText(200),
  image: imageSchema.extend({
    src: z.string({ error: "請從媒體庫選擇圖片" }).refine((src) => mediaKeyFromUrl(src) !== null, "請從媒體庫選擇圖片"),
    alt: z.string({ error: "請填寫圖片替代文字" }).max(120, "圖片替代文字最多 120 字").trim().min(1, "請填寫圖片替代文字"),
    label: text(40).default(""),
  }).nullish().transform((image) => image ?? null),
  published: z.boolean(),
  showInForm: z.boolean(),
  archived: z.boolean(),
});

// M10
export const faqSchema = z.object({
  id: itemId,
  question: requiredText(60),
  answer: requiredText(500),
  visible: z.boolean(),
  archived: z.boolean(),
});

// M11
export const testimonialSchema = z
  .object({
    id: itemId,
    name: text(20), // empty = anonymous
    body: requiredText(300),
    date: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
    consent: z.boolean(),
    visible: z.boolean(),
    archived: z.boolean(),
  })
  .refine((t) => !t.visible || t.consent, { message: "未取得刊登同意，不可設為顯示", path: ["visible"] });

// M13
export const REDIRECTS_MAX = 200;
// Paths that must never be redirected (admin UI, API, media files).
const RESERVED_REDIRECT_PREFIXES = ["/admin", "/api", "/media"];
export const isReservedRedirectPath = (path) => {
  const lower = path.toLowerCase();
  return RESERVED_REDIRECT_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`));
};
export const redirectSchema = z.object({
  id: itemId,
  // No whitespace / splat / placeholder / query characters: each entry becomes one `_redirects` line.
  from: z
    .string()
    .max(300)
    .regex(/^\/(?!\/)[^\s*:?#]*$/, "來源須以 / 開頭，且不能含空白或 * : ? #")
    .refine((v) => !isReservedRedirectPath(v), "後台（/admin）、API（/api）與媒體檔案（/media）的網址不能轉址"),
  to: href.refine((v) => !/\s/.test(v), "目的地不能含空白"),
});

// "/a/" and "/a" are the same page for duplicate / loop checks.
const normalizeRedirectPath = (path) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/**
 * Cross-item redirect rules: no duplicate sources, no redirect to itself, no loops.
 * `siteUrl` lets "https://<own site>/x" count as the internal path "/x".
 * @returns {{ index: number, field: "from" | "to", message: string }[]}
 */
export function redirectListIssues(redirects, siteUrl = "") {
  const issues = [];
  const internalPath = (to) => {
    let path = to;
    if (siteUrl && to.startsWith(siteUrl.replace(/\/+$/, "") + "/")) path = to.slice(siteUrl.replace(/\/+$/, "").length);
    if (!path.startsWith("/") || path.startsWith("//")) return null;
    return normalizeRedirectPath(path.split(/[?#]/)[0] || "/");
  };
  const targets = new Map();
  redirects.forEach((r, index) => {
    const from = normalizeRedirectPath(r.from);
    if (targets.has(from)) issues.push({ index, field: "from", message: `轉址來源重複：${r.from}` });
    else targets.set(from, internalPath(r.to));
  });
  redirects.forEach((r, index) => {
    const from = normalizeRedirectPath(r.from);
    const seen = new Set([from]);
    let next = internalPath(r.to);
    if (next === from) {
      issues.push({ index, field: "to", message: "目的地不能和來源相同" });
      return;
    }
    while (next && targets.has(next)) {
      if (seen.has(next)) {
        issues.push({ index, field: "to", message: "轉址形成循環，網頁會一直跳轉打不開" });
        return;
      }
      seen.add(next);
      next = targets.get(next);
    }
  });
  return issues;
}

// Public text of the contact form (labels etc.). Field `name` attributes stay fixed in code.
const formField = (extra = {}) => z.object({ label: requiredText(20), ...extra });
export const contactFormSchema = z.object({
  name: formField({ placeholder: text(60), maxLength: z.number().int().min(1).max(1000) }),
  service: formField({ emptyOption: requiredText(20), fallbackOption: requiredText(30) }),
  method: formField({ emptyOption: requiredText(20), options: z.array(requiredText(20)).min(1) }),
  contact: formField({ placeholder: text(60), maxLength: z.number().int().min(1).max(1000) }),
  message: formField({ placeholder: text(60), maxLength: z.number().int().min(1).max(1000), required: z.boolean() }),
  submitLabel: requiredText(20),
  offlineMessage: text(200).optional(),
});

const unique = (ctx, list, key, path, message) => {
  const seen = new Set();
  list.forEach((item, index) => {
    const value = item[key];
    if (seen.has(value)) ctx.addIssue({ code: "custom", message: `${message}：${value}`, path: [...path, index, key] });
    seen.add(value);
  });
};

export const siteContentSchema = z
  .object({
    schemaVersion: z.literal(1),
    site: siteSchema,
    nav: z.array(navItemSchema),
    footerNav: z.array(navItemSchema),
    pages: pagesSchema,
    customPages: z.array(customPageSchema),
    services: z.array(serviceSchema),
    faqs: z.array(faqSchema),
    testimonials: z.array(testimonialSchema),
    seo: z.object(Object.fromEntries(FIXED_PAGE_KEYS.map((key) => [key, seoEntrySchema]))),
    redirects: z.array(redirectSchema).max(REDIRECTS_MAX),
    contactForm: contactFormSchema,
  })
  .superRefine((content, ctx) => {
    unique(ctx, content.services, "name", ["services"], "服務名稱重複");
    unique(ctx, content.services, "id", ["services"], "服務 id 重複");
    unique(ctx, content.faqs, "id", ["faqs"], "問答 id 重複");
    unique(ctx, content.testimonials, "id", ["testimonials"], "回饋 id 重複");
    unique(ctx, content.customPages, "slug", ["customPages"], "網址代稱重複");
    unique(ctx, content.customPages, "id", ["customPages"], "自訂頁 id 重複");
    for (const issue of redirectListIssues(content.redirects, content.site.siteUrl)) {
      ctx.addIssue({ code: "custom", message: issue.message, path: ["redirects", issue.index, issue.field] });
    }
    unique(ctx, content.nav, "id", ["nav"], "選單 id 重複");
    unique(ctx, content.footerNav, "id", ["footerNav"], "頁尾選單 id 重複");

    // M08: custom page paths must not clash with reserved paths or redirect sources.
    const redirectSources = new Map(content.redirects.map((r, index) => [normalizeRedirectPath(r.from.toLowerCase()), index]));
    content.customPages.forEach((page, index) => {
      if (RESERVED_SLUGS.includes(page.slug)) {
        ctx.addIssue({ code: "custom", message: `網址代稱為保留字或已有固定頁面：${page.slug}`, path: ["customPages", index, "slug"] });
      }
      const redirectIndex = redirectSources.get(`/${page.slug}`);
      if (redirectIndex !== undefined) {
        ctx.addIssue({ code: "custom", message: `網址 /${page.slug}/ 已設定為轉址來源，請換一個網址代稱或先移除該轉址`, path: ["customPages", index, "slug"] });
        ctx.addIssue({ code: "custom", message: `這個網址是自訂頁面「${page.title}」的網址，不能設為轉址來源`, path: ["redirects", redirectIndex, "from"] });
      }
    });

    // M06-C: hidden/archived custom pages cannot be in a menu.
    const liveSlugs = new Set(content.customPages.filter((p) => p.status === "published").map((p) => p.slug));
    // M07 / M08: a button linking to a custom page that is a draft or archived would lead to a missing page.
    const offlineSlugs = new Set(content.customPages.filter((p) => p.status !== "published").map((p) => p.slug));
    const checkButtons = (value, path) => {
      if (Array.isArray(value)) return value.forEach((item, index) => checkButtons(item, [...path, index]));
      if (!value || typeof value !== "object") return;
      if (typeof value.label === "string" && typeof value.href === "string") {
        const slug = value.href.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "").toLowerCase();
        if (offlineSlugs.has(slug)) ctx.addIssue({ code: "custom", message: `按鈕連到未上線的自訂頁面：/${slug}/`, path: [...path, "href"] });
        return;
      }
      for (const [key, item] of Object.entries(value)) checkButtons(item, [...path, key]);
    };
    checkButtons(content.pages, ["pages"]);
    checkButtons(content.customPages, ["customPages"]);
    for (const menu of ["nav", "footerNav"]) {
      content[menu].forEach((item, index) => {
        if (item.kind === "custom" && !liveSlugs.has(item.slug)) {
          ctx.addIssue({ code: "custom", message: `選單指向未上線的頁面：${item.slug}`, path: [menu, index, "slug"] });
        }
      });
    }
  });

/** Parse + validate; throws an Error with a readable message on failure. */
export function parseSiteContent(data) {
  const result = siteContentSchema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues
      .slice(0, 20)
      .map((issue) => `- ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`網站內容驗證失敗：\n${details}`);
  }
  return result.data;
}

// ---- helpers shared by frontend / admin ----

export const lineWebUrl = (lineId) => `https://line.me/R/ti/p/${encodeURIComponent(lineId)}`;
export const lineAppUrl = (lineId) => `line://ti/p/${encodeURIComponent(lineId)}`;
export const instagramUrl = (account) => `https://www.instagram.com/${account}`;

export function navItemHref(item) {
  if (item.kind === "page") return FIXED_PAGES[item.page];
  if (item.kind === "custom") return `/${item.slug}/`;
  return item.url;
}

export const formatCopyright = (template, year = new Date().getFullYear()) => template.replaceAll("{year}", String(year));
