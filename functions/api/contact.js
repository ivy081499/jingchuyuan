// Contact form API (spec M09 / M14 / M15).
// E-mail stays the primary path; the inquiry record in D1 is best effort:
// - a D1 failure never blocks the e-mail or changes the visitor response
// - e-mail failed but the record was saved → success to the visitor, record keeps email_sent = 0
// - both failed → the existing error response
// Field limits / required "想聊的方向" / service whitelist come from the published content, recipients /
// subject / messages from form_settings; every read falls back to the built-in defaults (D1 not bound, errors).
// LOCAL ONLY: with LOCAL_FAKE_MAIL=1 on a localhost request, mail is logged instead of sent (no RESEND_API_KEY
// needed) and the X-Local-Fault header ("db", "mail", "no-rate-limit", comma separated) simulates failures /
// skips the in-memory rate limit for the smoke test. Production hosts never match, so none of this applies there.
import { DEFAULT_FAILURE_MESSAGE, DEFAULT_SUBJECT, DEFAULT_SUCCESS_MESSAGE, getFormRules, getFormSettings } from "../../server/lib/form-settings.js";
import { runDailyMaintenanceIfDue } from "../../server/lib/maintenance.js";

const CONTACT_TO_EMAIL = "jingchuyuan1413@gmail.com";
const CONTACT_FROM_EMAIL = "Jingchuyuan <noreply@jingchuyuan.com>";
const RESEND_API_URL = "https://api.resend.com/emails";
const TURNSTILE_API_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const FIELD_KEYS = {
  "姓名或暱稱": "name",
  "想詢問的服務": "service",
  "偏好的聯絡方式": "method",
  "聯絡資料": "contact",
  "想聊的方向": "message",
};
const LOCAL_DEV_ORIGINS = ["http://127.0.0.1:4321", "http://localhost:4321"];

const rateLimitStore = globalThis.__contactRateLimitStore || new Map();
globalThis.__contactRateLimitStore = rateLimitStore;

const jsonResponse = (body, status = 200, headers = {}) => {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
};

const errorResponse = (code, message = DEFAULT_FAILURE_MESSAGE, headers = {}) => {
  return jsonResponse(
    {
      ok: false,
      code,
      message,
    },
    400,
    headers,
  );
};

const successResponse = (headers = {}, message = DEFAULT_SUCCESS_MESSAGE) => {
  return jsonResponse({
    ok: true,
    message,
  }, 200, headers);
};

const logContactError = (code, detail = {}) => {
  console.error(
    "Contact form error",
    JSON.stringify({
      code,
      ...detail,
    }),
  );
};

const getField = (formData, name) => String(formData.get(name) || "").trim();

const isFieldTooLong = (limits) => ([label, value]) => value.length > limits[FIELD_KEYS[label]];

const isLocalHost = (request) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);

// Local fake mail / fault injection: never active on a real host, and only with LOCAL_FAKE_MAIL=1.
const isLocalFakeMail = (request, env) => env.LOCAL_FAKE_MAIL === "1" && isLocalHost(request);

const localFaults = (request, env) => {
  if (!isLocalFakeMail(request, env)) return new Set();
  return new Set(String(request.headers.get("X-Local-Fault") || "").split(",").map((v) => v.trim()));
};

const getRecipients = (env, settings) => (settings.recipients.length ? settings.recipients : env.CONTACT_TO_EMAIL || CONTACT_TO_EMAIL);

const saveInquiry = async (env, fields, emailSent, faults) => {
  try {
    if (faults.has("db")) throw new Error("simulated D1 failure (local X-Local-Fault)");
    if (!env.DB) return null;
    const [name, service, method, contact, message] = fields.map(([, value]) => value);
    const result = await env.DB.prepare(
      `INSERT INTO inquiries (created_at, name, service, contact_method, contact_value, message, status, email_sent)
       VALUES (?, ?, ?, ?, ?, ?, 'new', ?)`,
    )
      .bind(Date.now(), name, service, method, contact, message, emailSent ? 1 : 0)
      .run();
    return result.meta?.last_row_id ?? null;
  } catch (error) {
    logContactError("inquiry-save-failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

const getAllowedOrigins = (request, env) => {
  const currentOrigin = new URL(request.url).origin;
  const configuredOrigins = String(env.CONTACT_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return new Set([currentOrigin, ...LOCAL_DEV_ORIGINS, ...configuredOrigins]);
};

const hasAllowedOrigin = (request, env) => {
  const origin = request.headers.get("Origin");

  if (!origin) {
    return true;
  }

  return getAllowedOrigins(request, env).has(origin);
};

const getCorsHeaders = (request, env) => {
  const origin = request.headers.get("Origin");

  if (!origin || !getAllowedOrigins(request, env).has(origin)) {
    return {};
  }

  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Accept",
    Vary: "Origin",
  };
};

const getClientIp = (request) => request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "unknown";

const isRateLimited = (request) => {
  const now = Date.now();
  const clientIp = getClientIp(request);
  const current = rateLimitStore.get(clientIp);

  if (!current || current.resetAt <= now) {
    rateLimitStore.set(clientIp, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return false;
  }

  current.count += 1;
  return current.count > RATE_LIMIT_MAX;
};

const verifyTurnstile = async (request, env, formData) => {
  // Without the secret only localhost passes; a real host refuses rather than dropping bot protection.
  if (!env.TURNSTILE_SECRET_KEY) {
    if (isLocalHost(request)) return true;
    logContactError("turnstile-not-configured", { hint: "TURNSTILE_SECRET_KEY is not set; submissions are refused." });
    return false;
  }

  const token = getField(formData, "cf-turnstile-response");

  if (!token) {
    logContactError("missing-turnstile-token", {
      hint: "TURNSTILE_SECRET_KEY is set, but the form did not submit cf-turnstile-response. Check PUBLIC_TURNSTILE_SITE_KEY build variable and redeploy.",
    });
    return false;
  }

  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token,
    remoteip: getClientIp(request),
  });

  const response = await fetch(TURNSTILE_API_URL, {
    method: "POST",
    body,
  });

  if (!response.ok) {
    logContactError("turnstile-http-error", {
      status: response.status,
      body: await response.text(),
    });
    return false;
  }

  const result = await response.json();

  if (!result.success) {
    logContactError("turnstile-verification-failed", {
      errors: result["error-codes"] || [],
    });
  }

  return Boolean(result.success);
};

const escapeHtml = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const renderMessageHtml = (fields) => {
  const rows = fields
    .map(
      ([label, value]) => `
        <tr>
          <th align="left" style="padding:8px 12px;border-bottom:1px solid #eee;white-space:nowrap;">${escapeHtml(label)}</th>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;">${escapeHtml(value || "未填寫")}</td>
        </tr>`,
    )
    .join("");

  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#2f2a24;">
      <h2 style="margin:0 0 16px;">靜初苑網站聯絡表單</h2>
      <table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;max-width:680px;border:1px solid #eee;">
        ${rows}
      </table>
    </div>`;
};

export async function onRequestPost({ request, env, waitUntil }) {
  const responseHeaders = getCorsHeaders(request, env);

  if (!hasAllowedOrigin(request, env)) {
    logContactError("blocked-origin", {
      origin: request.headers.get("Origin"),
      expected: Array.from(getAllowedOrigins(request, env)),
    });
    return errorResponse("blocked-origin", undefined, responseHeaders);
  }

  // No cron on Pages: a submission also starts the daily retention cleanup when it is due (once per 24h).
  if (env.DB && typeof waitUntil === "function") waitUntil(runDailyMaintenanceIfDue(env));

  if (!localFaults(request, env).has("no-rate-limit") && isRateLimited(request)) {
    logContactError("rate-limited", {
      clientIp: getClientIp(request),
    });
    return errorResponse("rate-limited", undefined, responseHeaders);
  }

  const fakeMail = isLocalFakeMail(request, env);

  // Read only after origin and rate checks, including when mail is unavailable.
  const settings = await getFormSettings(env);
  const failureMessage = settings.failureMessage;

  if (!env.RESEND_API_KEY && !fakeMail) {
    logContactError("missing-resend-api-key");
    return errorResponse("missing-resend-api-key", failureMessage, responseHeaders);
  }

  try {
    const formData = await request.formData();

    if (getField(formData, "_honey")) {
      return successResponse(responseHeaders, settings.successMessage);
    }

    if (!(await verifyTurnstile(request, env, formData))) {
      return errorResponse("turnstile-failed", failureMessage, responseHeaders);
    }

    const fields = [
      ["姓名或暱稱", getField(formData, "姓名或暱稱")],
      ["想詢問的服務", getField(formData, "想詢問的服務")],
      ["偏好的聯絡方式", getField(formData, "偏好的聯絡方式")],
      ["聯絡資料", getField(formData, "聯絡資料")],
      ["想聊的方向", getField(formData, "想聊的方向")],
    ];

    // Never throws: built-in limits and "any service" when published content is unavailable.
    const rules = await getFormRules(env);

    const missingRequired = fields.slice(0, rules.messageRequired ? 5 : 4).some(([, value]) => !value);

    if (missingRequired) {
      logContactError("missing-required-field");
      return errorResponse("missing-required-field", failureMessage, responseHeaders);
    }

    if (fields.some(isFieldTooLong(rules.limits))) {
      logContactError("field-too-long");
      return errorResponse("field-too-long", failureMessage, responseHeaders);
    }

    // Not rejected: after a service is unpublished, visitors with the old page open would lose their inquiry
    // until the rebuild finishes. The 40-char field limit still applies; unknown values are only logged.
    if (rules.services && !rules.services.includes(fields[1][1])) {
      logContactError("unknown-service", { service: fields[1][1] });
    }

    const faults = localFaults(request, env);
    const from = env.CONTACT_FROM_EMAIL || CONTACT_FROM_EMAIL;
    const to = getRecipients(env, settings);
    const subject = settings.subject || DEFAULT_SUBJECT;
    const text = fields.map(([label, value]) => `${label}：${value || "未填寫"}`).join("\n");
    let emailErrorCode = null;

    try {
      if (fakeMail) {
        if (faults.has("mail")) throw new Error("simulated mail failure (local X-Local-Fault)");
        console.log(`[local-fake-mail] to=${[].concat(to).join(",")} subject=${subject}\n${text}`);
      } else {
        const response = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to,
            subject,
            html: renderMessageHtml(fields),
            text,
          }),
        });

        if (!response.ok) {
          emailErrorCode = "resend-api-error";
          logContactError("resend-api-error", {
            status: response.status,
            body: await response.text(),
            from,
            to,
          });
        }
      }
    } catch (error) {
      emailErrorCode = "unexpected-error";
      logContactError("unexpected-error", {
        message: error instanceof Error ? error.message : String(error),
      });
    }

    const inquiryId = await saveInquiry(env, fields, !emailErrorCode, faults);

    if (emailErrorCode && !inquiryId) {
      return errorResponse(emailErrorCode, failureMessage, responseHeaders);
    }

    if (emailErrorCode) {
      logContactError("email-failed-inquiry-saved", { inquiryId });
    }

    return successResponse(responseHeaders, settings.successMessage);
  } catch (error) {
    logContactError("unexpected-error", {
      message: error instanceof Error ? error.message : String(error),
    });
    return errorResponse("unexpected-error", failureMessage, responseHeaders);
  }
}

export function onRequestOptions({ request, env }) {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request, env),
  });
}

export function onRequest() {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "POST",
    },
  });
}
