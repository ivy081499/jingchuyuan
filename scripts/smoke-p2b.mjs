#!/usr/bin/env node
// P2b smoke test: services / FAQ / testimonials drafts (M09–M11), against LOCAL `wrangler pages dev` (npm run dev:full).
// Uses only test accounts (*@example.test) in the LOCAL D1 database. Draft content it
// changes is saved back to the original value at the end.
// Usage: npm run smoke:p2b        (SMOKE_BASE_URL defaults to http://127.0.0.1:3100)
import { execFileSync } from "node:child_process";
import { hashPassword } from "../server/lib/password.js";

const BASE = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:3100").replace(/\/+$/, "");
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) {
  console.error("Refusing to run: SMOKE_BASE_URL must point to localhost.");
  process.exit(2);
}

const EDITOR = "smoke-p2b-editor@example.test";
const SUPPORT = "smoke-p2b-support@example.test";
const PASSWORD = "smoke-p2b-pass-1234";

// ---------- helpers ----------
const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
function sql(command) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "-c", "wrangler.local.toml", "--json", "--command", command], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out).flatMap((r) => r.results || []);
}

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function call(path, { method = "GET", body, cookie, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (method !== "GET") headers.Origin = BASE;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data, headers: res.headers, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
}

async function loginAs(email) {
  const r = await call("/api/admin/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  return r.cookie;
}
const putDraft = (cookie, key, revision, data) => call(`/api/admin/drafts/${key}`, { method: "PUT", cookie, body: { revision, data } });
const clone = (value) => structuredClone(value);

// ---------- setup ----------
console.log(`Smoke P2b against ${BASE}`);
try {
  await fetch(`${BASE}/`);
} catch {
  console.error("Local server not reachable. Start it first: npm run dev:full");
  process.exit(2);
}

const { hash, salt } = await hashPassword(PASSWORD);
const now = Date.now();
sql(
  [
    [EDITOR, "P2b 編輯者", "editor"],
    [SUPPORT, "P2b 客服", "support"],
  ]
    .map(
      ([email, name, role]) => `DELETE FROM login_attempts WHERE email = ${q(email)};
INSERT INTO admin_users (email, name, role, password_hash, password_salt, must_change_password, status, failed_count, created_at)
VALUES (${q(email)}, ${q(name)}, ${q(role)}, ${q(hash)}, ${q(salt)}, 0, 'active', 0, ${now})
ON CONFLICT(email) DO UPDATE SET role=excluded.role, name=excluded.name, password_hash=excluded.password_hash,
  password_salt=excluded.password_salt, must_change_password=0, status='active', failed_count=0, locked_until=NULL;`,
    )
    .join("\n"),
);
const editorCookie = await loginAs(EDITOR);
const supportCookie = await loginAs(SUPPORT);

// ---------- tests ----------
const getDraft = async (key) => {
  const res = await call(`/api/admin/drafts/${key}`, { cookie: editorCookie });
  if (res.status !== 200) throw new Error(`GET draft ${key} failed: ${res.status}`);
  return res.data.draft;
};
const originals = {};
for (const key of ["services", "faqs", "testimonials"]) originals[key] = await getDraft(key);
const revisions = Object.fromEntries(Object.entries(originals).map(([key, d]) => [key, d.revision]));
const hasIssue = (res, pattern) => res.status === 400 && res.data?.code === "invalid-content" && res.data.issues?.some((i) => pattern.test(i.path));
// Expect a 400 whose issues mention `pattern`; the draft revision must not move.
async function expectRejected(name, key, data, pattern) {
  const res = await putDraft(editorCookie, key, revisions[key], data);
  check(name, hasIssue(res, pattern), `${res.status} ${JSON.stringify(res.data?.issues || res.data)}`);
}

console.log("Services (M09)");
const services = clone(originals.services.data);
const newService = { id: `smoke-${now.toString(36)}`, name: "冒煙測試服務", price: "$1", description: "測試用介紹", image: null, published: false, showInForm: true, archived: true };
services.services.push(newService);
services.services.reverse(); // reorder
let r = await putDraft(editorCookie, "services", revisions.services, services);
check("save services draft (new archived item + reorder) → 200", r.status === 200 && r.data?.draft?.revision === revisions.services + 1, JSON.stringify(r.data));
check("saved order kept", r.data?.draft?.data?.services?.[0]?.id === newService.id);
revisions.services = r.data?.draft?.revision ?? revisions.services;

const src = "/media/smoke-service.webp";
const alt = "圖".repeat(120);
const withImage = clone(services);
withImage.services[0].image = { src, alt };
r = await putDraft(editorCookie, "services", revisions.services, withImage);
check("service image with 120-char alt → 200", r.status === 200 && r.data?.draft?.revision === revisions.services + 1);
revisions.services = r.data?.draft?.revision ?? revisions.services;
const savedImage = (await getDraft("services")).data.services[0].image;
check("service image survives reload", savedImage?.src === src && savedImage?.alt === alt);

for (const [image, field, message] of [
  ...["/images/old.jpg", "https://example.test/image.jpg", "/media/../bad.jpg", ""].map((url) => [
    { src: url, alt }, "src", "請從媒體庫選擇圖片",
  ]),
  [{ src }, "alt", "請填寫圖片替代文字"],
  [{ src, alt: "   " }, "alt", "請填寫圖片替代文字"],
  [{ src, alt: alt + "片" }, "alt", "圖片替代文字最多 120 字"],
]) {
  const invalid = clone(services);
  invalid.services[0].image = image;
  const res = await putDraft(editorCookie, "services", revisions.services, invalid);
  check(`invalid service image ${field} (${field === "src" ? image.src : image.alt?.length}) → 400`,
    res.status === 400 && res.data?.code === "invalid-content" &&
    res.data.issues?.some((issue) => issue.path === `services.0.image.${field}` && issue.message === message));
}

const firstName = originals.services.data.services[0]?.name;
const dup = clone(services);
dup.services[0].name = firstName;
await expectRejected("duplicate service name (with archived item) → 400", "services", dup, /^services\.\d+\.name$/);
const dupSpaced = clone(services);
dupSpaced.services[0].name = ` ${firstName} `;
await expectRejected("duplicate name differing only by spaces → 400", "services", dupSpaced, /^services\.\d+\.name$/);
for (const [field, max] of [["name", 20], ["price", 40], ["description", 200]]) {
  const over = clone(services);
  over.services[0][field] = "字".repeat(max + 1);
  await expectRejected(`service ${field} > ${max} chars → 400`, "services", over, new RegExp(`^services\\.0\\.${field}$`));
}
const noName = clone(services);
noName.services[0].name = "  ";
await expectRejected("empty service name → 400", "services", noName, /^services\.0\.name$/);
const noDescription = clone(services);
noDescription.services[0].description = "";
await expectRejected("empty service description → 400", "services", noDescription, /^services\.0\.description$/);

console.log("FAQ (M10)");
const faqs = clone(originals.faqs.data);
faqs.faqs.push({ id: `smoke-${now.toString(36)}`, question: "冒煙測試問題？", answer: "冒煙測試答案。", visible: false, archived: false });
r = await putDraft(editorCookie, "faqs", revisions.faqs, faqs);
check("save faqs draft → 200", r.status === 200, JSON.stringify(r.data));
revisions.faqs = r.data?.draft?.revision ?? revisions.faqs;
for (const [field, max] of [["question", 60], ["answer", 500]]) {
  const over = clone(faqs);
  over.faqs[0][field] = "字".repeat(max + 1);
  await expectRejected(`faq ${field} > ${max} chars → 400`, "faqs", over, new RegExp(`^faqs\\.0\\.${field}$`));
}

console.log("Testimonials (M11)");
const testimonials = clone(originals.testimonials.data);
testimonials.testimonials.push({ id: `smoke-${now.toString(36)}`, name: "", body: "冒煙測試回饋。", date: "2026-01-02", consent: true, visible: true, archived: false });
r = await putDraft(editorCookie, "testimonials", revisions.testimonials, testimonials);
check("save testimonials draft (visible with consent) → 200", r.status === 200, JSON.stringify(r.data));
revisions.testimonials = r.data?.draft?.revision ?? revisions.testimonials;
const last = testimonials.testimonials.length - 1;
const noConsent = clone(testimonials);
noConsent.testimonials[last].consent = false;
await expectRejected("visible testimonial without consent → 400", "testimonials", noConsent, new RegExp(`^testimonials\\.${last}\\.visible$`));
for (const [field, max] of [["name", 20], ["body", 300]]) {
  const over = clone(testimonials);
  over.testimonials[last][field] = "字".repeat(max + 1);
  await expectRejected(`testimonial ${field} > ${max} chars → 400`, "testimonials", over, new RegExp(`^testimonials\\.${last}\\.${field}$`));
}
const badDate = clone(testimonials);
badDate.testimonials[last].date = "2026/01/02";
await expectRejected("testimonial bad date → 400", "testimonials", badDate, new RegExp(`^testimonials\\.${last}\\.date$`));

r = await call("/api/admin/drafts", { cookie: editorCookie });
check(
  "rejected saves left revisions unchanged",
  ["services", "faqs", "testimonials"].every((key) => r.data?.modules?.find((m) => m.key === key)?.revision === revisions[key]),
);

console.log("Permissions");
for (const key of ["services", "faqs", "testimonials"]) {
  r = await call(`/api/admin/drafts/${key}`, { cookie: supportCookie });
  check(`support GET /drafts/${key} → 403`, r.status === 403);
  r = await putDraft(supportCookie, key, revisions[key], originals[key].data);
  check(`support PUT /drafts/${key} → 403`, r.status === 403 && r.data?.code === "forbidden");
}

console.log("Restore");
for (const key of ["services", "faqs", "testimonials"]) {
  r = await putDraft(editorCookie, key, revisions[key], originals[key].data);
  const back = await getDraft(key);
  check(`${key} draft restored to original content`, r.status === 200 && JSON.stringify(back.data) === JSON.stringify(originals[key].data));
}

// ---------- cleanup ----------
sql(`DELETE FROM admin_sessions WHERE user_id IN (SELECT id FROM admin_users WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)}));
DELETE FROM login_attempts WHERE email IN (${q(EDITOR)}, ${q(SUPPORT)});`);

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
