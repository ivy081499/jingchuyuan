<script setup>
import { ref } from "vue";
import { api } from "../api.js";

const props = defineProps({ token: { type: String, default: "" } });

const password = ref("");
const confirm = ref("");
const error = ref("");
const done = ref("");
const busy = ref(false);

async function submit() {
  error.value = "";
  if (password.value.length < 10) {
    error.value = "密碼至少需要 10 個字元";
    return;
  }
  if (password.value !== confirm.value) {
    error.value = "兩次輸入的密碼不一致";
    return;
  }
  busy.value = true;
  const result = await api("/auth/reset", { method: "POST", body: { token: props.token, password: password.value } });
  busy.value = false;
  if (result.ok) {
    done.value = result.data.message;
    password.value = confirm.value = "";
    // Drop the token from the address bar.
    history.replaceState(null, "", "#/reset");
  } else error.value = result.data.message;
}
</script>

<template>
  <div class="auth-page">
    <div class="auth-card">
      <p class="auth-brand">靜初苑</p>
      <p class="auth-sub">網站後台</p>
      <h2>重設密碼</h2>
      <p v-if="done" class="notice" role="status">{{ done }}</p>
      <p v-else-if="!props.token" class="alert">重設連結不完整，請重新申請。</p>
      <form v-else class="form" novalidate @submit.prevent="submit">
        <label>
          新密碼
          <input v-model="password" type="password" autocomplete="new-password" maxlength="200" required />
        </label>
        <label>
          再輸入一次新密碼
          <input v-model="confirm" type="password" autocomplete="new-password" maxlength="200" required />
        </label>
        <p class="hint">至少 10 個字元。</p>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <button class="btn" type="submit" :disabled="busy">{{ busy ? "送出中…" : "設定新密碼" }}</button>
      </form>
    </div>
    <p class="auth-footer"><a href="#/rescue">回到登入</a> · <a href="#/forgot">重新申請連結</a></p>
  </div>
</template>
