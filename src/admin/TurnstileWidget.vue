<script setup>
// Renders Cloudflare Turnstile only when a site key is configured.
import { onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps({ siteKey: { type: String, required: true } });
const emit = defineEmits(["token"]);
const el = ref(null);
let widgetId = null;

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadScript() {
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${SCRIPT_SRC}"]`);
    const script = existing || document.createElement("script");
    script.addEventListener("load", () => resolve());
    script.addEventListener("error", () => reject(new Error("turnstile-load-failed")));
    if (!existing) {
      script.src = SCRIPT_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
}

onMounted(async () => {
  try {
    await loadScript();
    widgetId = window.turnstile.render(el.value, {
      sitekey: props.siteKey,
      callback: (token) => emit("token", token),
      "expired-callback": () => emit("token", ""),
      "error-callback": () => emit("token", ""),
    });
  } catch {
    emit("token", "");
  }
});

onBeforeUnmount(() => {
  if (widgetId !== null) window.turnstile?.remove?.(widgetId);
});

defineExpose({
  reset: () => {
    if (widgetId !== null) window.turnstile?.reset?.(widgetId);
    emit("token", "");
  },
});
</script>

<template>
  <div ref="el" class="turnstile"></div>
</template>
