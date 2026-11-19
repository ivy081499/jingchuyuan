// Outgoing e-mail. Without RESEND_API_KEY (local dev) the message is only logged.
const RESEND_API_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "Jingchuyuan <noreply@jingchuyuan.com>";

export async function sendMail(env, { to, subject, text, html }) {
  if (!env.RESEND_API_KEY) {
    console.log(`[dev-mail] to=${to} subject=${subject}\n${text}`);
    return { ok: true, logged: true };
  }

  const response = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.ADMIN_FROM_EMAIL || env.CONTACT_FROM_EMAIL || DEFAULT_FROM,
      to,
      subject,
      text,
      html,
    }),
  });

  if (!response.ok) {
    console.error("mail-send-failed", response.status, await response.text());
    return { ok: false };
  }
  return { ok: true };
}

export const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
