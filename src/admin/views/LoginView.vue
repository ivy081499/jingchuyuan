<script setup>
import { ref } from "vue";
import { api } from "../api.js";
import TurnstileWidget from "../TurnstileWidget.vue";

const props = defineProps({ turnstileSiteKey: { type: String, default: "" } });
const emit = defineEmits(["logged-in"]);

const email = ref("");
const password = ref("");
const remember = ref(false);
const turnstileToken = ref("");
const turnstile = ref(null);
const error = ref("");
const busy = ref(false);

async function submit() {
  error.value = "";
  if (!email.value.trim() || !password.value) {
    error.value = "請輸入 Email 與密碼";
    return;
  }
  if (props.turnstileSiteKey && !turnstileToken.value) {
    error.value = "請先完成機器人驗證";
    return;
  }
  busy.value = true;
  const result = await api("/auth/login", {
    method: "POST",
    body: { email: email.value.trim(), password: password.value, remember: remember.value, turnstileToken: turnstileToken.value },
  });
  busy.value = false;
  if (result.ok) {
    password.value = "";
    emit("logged-in");
    return;
  }
  error.value = result.data.message;
  turnstile.value?.reset();
}
</script>

<template>
  <div class="auth-page">
    <div class="auth-card">
      <p class="auth-brand">靜初苑</p>
      <p class="auth-sub">網站後台</p>
      <form class="form" novalidate @submit.prevent="submit">
        <label>
          Email
          <input v-model="email" type="email" autocomplete="username" maxlength="254" required />
        </label>
        <label>
          密碼
          <input v-model="password" type="password" autocomplete="current-password" maxlength="200" required />
        </label>
        <label class="check">
          <input v-model="remember" type="checkbox" />
          記住我（7 天內免重新登入）
        </label>
        <TurnstileWidget v-if="props.turnstileSiteKey" ref="turnstile" :site-key="props.turnstileSiteKey" @token="turnstileToken = $event" />
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <button class="btn" type="submit" :disabled="busy">{{ busy ? "登入中…" : "登入" }}</button>
      </form>
    </div>
    <p class="auth-footer"><a href="#/forgot">忘記密碼？</a></p>
  </div>
</template>
