// GET /api/form-config — public contact form settings (spec §6, M14): field text, options, limits and the
// visitor-facing messages. Never includes the notification recipients or subject.
// Falls back to the built-in defaults when D1 / content is unavailable.
import { getFormRules, getFormSettings } from "../../server/lib/form-settings.js";
import { json } from "../../server/lib/http.js";

export async function onRequestGet({ env }) {
  const [rules, settings] = await Promise.all([getFormRules(env), getFormSettings(env)]);
  const form = rules.form;
  return json(
    {
      ok: true,
      fields: form
        ? {
            name: { label: form.name?.label, placeholder: form.name?.placeholder, maxLength: rules.limits.name, required: true },
            service: { label: form.service?.label, emptyOption: form.service?.emptyOption, maxLength: rules.limits.service, required: true },
            method: { label: form.method?.label, emptyOption: form.method?.emptyOption, maxLength: rules.limits.method, required: true },
            contact: { label: form.contact?.label, placeholder: form.contact?.placeholder, maxLength: rules.limits.contact, required: true },
            message: { label: form.message?.label, placeholder: form.message?.placeholder, maxLength: rules.limits.message, required: rules.messageRequired },
            submitLabel: form.submitLabel,
          }
        : null,
      limits: rules.limits,
      messageRequired: rules.messageRequired,
      serviceOptions: rules.services,
      methodOptions: Array.isArray(form?.method?.options) ? form.method.options : null,
      messages: { success: settings.successMessage, failure: settings.failureMessage },
    },
    200,
    { "Cache-Control": "public, max-age=60", "X-Content-Type-Options": "nosniff" },
  );
}
