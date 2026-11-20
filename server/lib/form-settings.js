// Contact form settings (spec M14) and the rules /api/contact enforces.
//
// Single source of truth, split by when a change takes effect:
// - Public form text and limits (labels, placeholders, max lengths 1–1000, "想聊的方向" required, contact-method
//   options, service list) live in the PUBLISHED site content (`contactForm` + `services`, edited as the
//   `contact_form` / `services` drafts). The static page is built from that same published content, so the limits
//   shown in the form and the limits the API enforces always come from one place; they change on 發布.
// - Private / operational settings (notification recipients, subject, success / failure messages) live in the
//   `form_settings` row and take effect immediately.
// Every reader here falls back to the built-in defaults (the values the form used before the admin backend) on
// any error or when D1 is not bound, so the contact form never stops because of the admin side.
import { getPublishedContent } from "./content.js";

export const DEFAULT_SUBJECT = "靜初苑網站聯絡表單";
export const DEFAULT_SUCCESS_MESSAGE = "發送成功";
export const DEFAULT_FAILURE_MESSAGE = "表單暫時無法送出，請稍後再試，或直接透過 LINE 聯絡。";
// Always accepted as the service, besides the published services (spec M09).
export const FIXED_SERVICE_OPTION = "還不確定，想先詢問";

export const SETTINGS_LIMITS = { subject: 100, successMessage: 100, failureMessage: 200, recipientsMin: 1, recipientsMax: 3 };

export const DEFAULT_FORM_SETTINGS = Object.freeze({
  recipients: [],
  subject: DEFAULT_SUBJECT,
  successMessage: DEFAULT_SUCCESS_MESSAGE,
  failureMessage: DEFAULT_FAILURE_MESSAGE,
});

// Pre-admin limits (functions/api/contact.js FIELD_LIMITS) — used when published content is unavailable.
export const DEFAULT_LIMITS = Object.freeze({ name: 10, service: 40, method: 40, contact: 160, message: 300 });

const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
export const isValidEmail = (value) => typeof value === "string" && value.length <= 254 && EMAIL_PATTERN.test(value);

const textOk = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/**
 * Validates a PUT body. Returns { data } or { issues: [{ field, message }] }.
 * Recipients are trimmed, lower-cased and de-duplicated.
 */
export function validateFormSettings(body) {
  const issues = [];
  const input = body && typeof body === "object" ? body : {};
  const recipients = Array.isArray(input.recipients)
    ? [...new Set(input.recipients.map((r) => (typeof r === "string" ? r.trim().toLowerCase() : "")).filter(Boolean))]
    : [];
  if (recipients.length < SETTINGS_LIMITS.recipientsMin || recipients.length > SETTINGS_LIMITS.recipientsMax) {
    issues.push({ field: "recipients", message: "通知收件信箱請設定 1～3 個" });
  }
  recipients.forEach((r, index) => {
    if (!isValidEmail(r)) issues.push({ field: `recipients.${index}`, message: `Email 格式不正確：${r.slice(0, 60)}` });
  });
  if (!textOk(input.subject, SETTINGS_LIMITS.subject)) issues.push({ field: "subject", message: `通知信主旨必填，最多 ${SETTINGS_LIMITS.subject} 字` });
  if (!textOk(input.successMessage, SETTINGS_LIMITS.successMessage)) {
    issues.push({ field: "successMessage", message: `送出成功訊息必填，最多 ${SETTINGS_LIMITS.successMessage} 字` });
  }
  if (!textOk(input.failureMessage, SETTINGS_LIMITS.failureMessage)) {
    issues.push({ field: "failureMessage", message: `送出失敗訊息必填，最多 ${SETTINGS_LIMITS.failureMessage} 字` });
  }
  if (issues.length) return { issues };
  return {
    data: { recipients, subject: input.subject.trim(), successMessage: input.successMessage.trim(), failureMessage: input.failureMessage.trim() },
  };
}

/** Stored settings merged over the defaults; invalid stored values fall back one by one. Never throws. */
export async function getFormSettings(env) {
  const settings = { ...DEFAULT_FORM_SETTINGS, recipients: [], stored: false, updatedAt: null, updatedBy: null };
  if (!env?.DB) return settings;
  try {
    const row = await env.DB.prepare("SELECT data, updated_at, updated_by FROM form_settings WHERE id = 1").first();
    if (!row) return settings;
    const data = JSON.parse(row.data);
    if (Array.isArray(data.recipients)) {
      const valid = data.recipients.filter(isValidEmail).slice(0, SETTINGS_LIMITS.recipientsMax);
      if (valid.length) settings.recipients = valid;
    }
    if (textOk(data.subject, SETTINGS_LIMITS.subject)) settings.subject = data.subject;
    if (textOk(data.successMessage, SETTINGS_LIMITS.successMessage)) settings.successMessage = data.successMessage;
    if (textOk(data.failureMessage, SETTINGS_LIMITS.failureMessage)) settings.failureMessage = data.failureMessage;
    settings.stored = true;
    settings.updatedAt = row.updated_at;
    settings.updatedBy = row.updated_by;
  } catch (error) {
    console.error("form-settings-unavailable", error instanceof Error ? error.message : String(error));
  }
  return settings;
}

export async function saveFormSettings(env, data, actorId) {
  await env.DB.prepare(
    `INSERT INTO form_settings (id, data, updated_at, updated_by) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  )
    .bind(JSON.stringify(data), Date.now(), actorId)
    .run();
}

const limitOk = (value) => Number.isInteger(value) && value >= 1 && value <= 1000;

/**
 * Field rules from the published content. Never throws.
 * `services` is null when content is unavailable — the API then accepts any service up to the length limit.
 * @returns {Promise<{ limits: typeof DEFAULT_LIMITS, messageRequired: boolean, services: string[] | null, form: object | null, fromContent: boolean }>}
 */
export async function getFormRules(env) {
  const rules = { limits: { ...DEFAULT_LIMITS }, messageRequired: false, services: null, form: null, fromContent: false };
  if (!env?.DB) return rules;
  try {
    const { content } = await getPublishedContent(env);
    const form = content?.contactForm;
    if (!form || !Array.isArray(content.services)) return rules;
    if (limitOk(form.name?.maxLength)) rules.limits.name = form.name.maxLength;
    if (limitOk(form.contact?.maxLength)) rules.limits.contact = form.contact.maxLength;
    if (limitOk(form.message?.maxLength)) rules.limits.message = form.message.maxLength;
    rules.messageRequired = form.message?.required === true;
    const names = content.services
      .filter((s) => s && s.published && s.showInForm && !s.archived && typeof s.name === "string")
      .map((s) => s.name);
    const fallback = typeof form.service?.fallbackOption === "string" ? form.service.fallbackOption : FIXED_SERVICE_OPTION;
    rules.services = [...new Set([...names, fallback, FIXED_SERVICE_OPTION])];
    rules.form = form;
    rules.fromContent = true;
  } catch (error) {
    console.error("form-rules-unavailable", error instanceof Error ? error.message : String(error));
  }
  return rules;
}
