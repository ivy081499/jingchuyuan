<script setup>
import { ref } from "vue";
import { api } from "../api.js";
import TurnstileWidget from "../TurnstileWidget.vue";

const props = defineProps({ turnstileSiteKey: { type: String, default: "" } });

const email = ref("");
const turnstileToken = ref("");
const turnstile = ref(null);
const error = ref("");
const done = ref("");
const busy = ref(false);

async function submit() {
  error.value = "";
  if (!email.value.trim()) {
    error.value = "請輸入 Email";
    return;
  }
  if (props.turnstileSiteKey && !turnstileToken.value) {
    error.value = "請先完成機器人驗證";
    return;
  }
  busy.value = true;
  const result = await api("/auth/forgot", { method: "POST", body: { email: email.value.trim(), turnstileToken: turnstileToken.value } });
  busy.value = false;
  if (result.ok) done.value = result.data.message;
  else {
    error.value = result.data.message;
    turnstile.value?.reset();
  }
}
</script>

<template>
  <div class="auth-page">
    <div class="auth-card">
      <p class="auth-brand">靜初苑</p>
      <p class="auth-sub">網站後台</p>
      <h2>忘記密碼</h2>
      <p v-if="done" class="notice" role="status">{{ done }}</p>
      <form v-else class="form" novalidate @submit.prevent="submit">
        <p class="hint">輸入後台帳號的 Email，我們會寄出重設密碼連結。</p>
        <label>
          Email
          <input v-model="email" type="email" autocomplete="username" maxlength="254" required />
        </label>
        <TurnstileWidget v-if="props.turnstileSiteKey" ref="turnstile" :site-key="props.turnstileSiteKey" @token="turnstileToken = $event" />
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <button class="btn" type="submit" :disabled="busy">{{ busy ? "送出中…" : "寄送重設連結" }}</button>
      </form>
    </div>
    <p class="auth-footer"><a href="#/rescue">回到登入</a></p>
  </div>
</template>
