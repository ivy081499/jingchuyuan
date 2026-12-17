<script setup>
import { onMounted, ref } from "vue";
import { api } from "../api.js";
import TurnstileWidget from "../TurnstileWidget.vue";

const props = defineProps({ rescue: Boolean, turnstileSiteKey: { type: String, default: "" } });
const emit = defineEmits(["logged-in"]);

const email = ref("");
const password = ref("");
const remember = ref(false);
const turnstileToken = ref("");
const turnstile = ref(null);
const error = ref("");
const busy = ref(false);

const googleEnabled = ref(false);
onMounted(async () => {
  if (props.rescue) return;
  const url = new URL(location.href);
  const reason = url.searchParams.get("google");
  if (reason) {
    error.value = reason === "denied" ? "此 Google 帳號沒有後台權限"
      : reason === "limited" ? "嘗試次數過多，請 10 分鐘後再試" : "Google 登入未完成，請再試一次";
    url.searchParams.delete("google");
    history.replaceState(history.state, "", url);
  }
  const result = await api("/auth/google/start?status");
  googleEnabled.value = result.ok && result.data.enabled;
  if (!googleEnabled.value && !error.value) error.value = "Google 登入暫時無法使用，請稍後重新整理或聯絡管理員";
});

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
      <p v-if="!rescue && error" class="alert" role="alert">{{ error }}</p>
      <form v-if="rescue" class="form" novalidate @submit.prevent="submit">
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
      <a v-if="googleEnabled" class="google-login" href="/api/admin/auth/google/start">
        <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6C44.4 38.02 46.98 31.85 46.98 24.55z"/>
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
        </svg>
        使用 Google 帳號登入
      </a>
    </div>
    <p v-if="rescue" class="auth-footer"><a href="#/forgot">忘記密碼？</a></p>
  </div>
</template>

<style scoped>
.google-login {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 12px;
  min-height: 46px;
  border: 1px solid #747775;
  border-radius: 6px;
  background: white;
  color: #1f1f1f;
  text-decoration: none;
  font: 500 14px Roboto, sans-serif;
}
.google-login:hover { background: #f8fafd; }
.google-login:focus-visible { outline: 2px solid #1555ad; outline-offset: 3px; }
</style>
