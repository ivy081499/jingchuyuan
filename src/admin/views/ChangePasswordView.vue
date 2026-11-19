<script setup>
import { ref } from "vue";
import { api } from "../api.js";

const props = defineProps({ forced: { type: Boolean, default: false } });
const emit = defineEmits(["changed", "unauthorized"]);

const current = ref("");
const next = ref("");
const confirm = ref("");
const error = ref("");
const done = ref("");
const busy = ref(false);

async function submit() {
  error.value = "";
  done.value = "";
  if (!current.value) {
    error.value = "請輸入目前密碼";
    return;
  }
  if (next.value.length < 10) {
    error.value = "新密碼至少需要 10 個字元";
    return;
  }
  if (next.value !== confirm.value) {
    error.value = "兩次輸入的新密碼不一致";
    return;
  }
  busy.value = true;
  const result = await api("/auth/change-password", { method: "POST", body: { currentPassword: current.value, newPassword: next.value } });
  busy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message;
    return;
  }
  current.value = next.value = confirm.value = "";
  done.value = result.data.message;
  emit("changed");
}
</script>

<template>
  <div class="auth-card">
    <template v-if="props.forced">
      <p class="auth-brand">靜初苑</p>
      <p class="auth-sub">網站後台</p>
    </template>
    <h2>{{ props.forced ? "首次登入，請先設定新密碼" : "變更密碼" }}</h2>
    <form class="form" novalidate @submit.prevent="submit">
      <label>
        目前密碼
        <input v-model="current" type="password" autocomplete="current-password" maxlength="200" required />
      </label>
      <label>
        新密碼
        <input v-model="next" type="password" autocomplete="new-password" maxlength="200" required />
      </label>
      <label>
        再輸入一次新密碼
        <input v-model="confirm" type="password" autocomplete="new-password" maxlength="200" required />
      </label>
      <p class="hint">至少 10 個字元。變更後，其他裝置上的登入會被登出。</p>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <p v-if="done" class="notice" role="status">{{ done }}</p>
      <button class="btn" type="submit" :disabled="busy">{{ busy ? "儲存中…" : "儲存新密碼" }}</button>
    </form>
  </div>
</template>
