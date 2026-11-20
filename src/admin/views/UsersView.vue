<script setup>
// M02 帳號管理 (super admin): list, create (temporary password shown once, or invitation e-mail), edit name / role,
// disable / enable, send a password e-mail. The API enforces every rule; this screen only mirrors them.
import { onMounted, reactive, ref } from "vue";
import { ROLES } from "../../lib/admin/permissions.js";
import { api } from "../api.js";
import AdminModal from "../components/AdminModal.vue";
import { formatDateTime } from "../publish.js";

const emit = defineEmits(["unauthorized"]);

const loading = ref(true);
const error = ref("");
const notice = ref("");
const users = ref([]);
const selfId = ref(null);
const busyId = ref(null);

const roleOptions = Object.entries(ROLES).map(([value, label]) => ({ value, label }));

async function load() {
  loading.value = true;
  const result = await api("/users");
  loading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message;
    return;
  }
  users.value = result.data.users;
  selfId.value = result.data.selfId;
}
onMounted(load);

function show(result) {
  if (result.status === 401) {
    emit("unauthorized");
    return false;
  }
  if (!result.ok) {
    notice.value = "";
    error.value = result.data.message;
    return false;
  }
  error.value = "";
  notice.value = result.data.message || "";
  return true;
}

// ---------- create ----------
const creating = ref(false);
const createForm = reactive({ name: "", email: "", role: "editor", mode: "invite" });
const createError = ref("");
const createBusy = ref(false);
const created = ref(null); // { email, temporaryPassword } shown once
const copied = ref(false);

function openCreate() {
  Object.assign(createForm, { name: "", email: "", role: "editor", mode: "invite" });
  createError.value = "";
  created.value = null;
  copied.value = false;
  creating.value = true;
}
function closeCreate() {
  if (created.value && !window.confirm("臨時密碼關閉後就不會再顯示，確定已經複製了嗎？")) return;
  creating.value = false;
  created.value = null;
}
async function submitCreate() {
  createError.value = "";
  if (!createForm.name.trim()) return (createError.value = "請填寫姓名");
  if (!createForm.email.trim()) return (createError.value = "請填寫 Email");
  createBusy.value = true;
  const result = await api("/users", { method: "POST", body: { ...createForm } });
  createBusy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) return (createError.value = result.data.message);
  await load();
  if (result.data.temporaryPassword) {
    created.value = { email: result.data.user.email, temporaryPassword: result.data.temporaryPassword };
    error.value = "";
    notice.value = "";
  } else {
    creating.value = false;
    show(result);
  }
}
async function copyPassword() {
  try {
    await navigator.clipboard.writeText(created.value.temporaryPassword);
    copied.value = true;
  } catch {
    copied.value = false;
  }
}

// ---------- edit ----------
const editing = ref(null); // user being edited
const editForm = reactive({ name: "", role: "editor" });
const editError = ref("");
const editBusy = ref(false);

function openEdit(user) {
  editing.value = user;
  Object.assign(editForm, { name: user.name, role: user.role });
  editError.value = "";
}
async function submitEdit() {
  editError.value = "";
  if (!editForm.name.trim()) return (editError.value = "請填寫姓名");
  editBusy.value = true;
  const body = { name: editForm.name };
  if (editing.value.id !== selfId.value) body.role = editForm.role;
  const result = await api(`/users/${editing.value.id}`, { method: "PATCH", body });
  editBusy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) return (editError.value = result.data.message);
  editing.value = null;
  show(result);
  await load();
}

// ---------- status / reset ----------
async function setStatus(user, status) {
  if (status === "disabled" && !window.confirm(`確定要停用「${user.name}」？對方會立即被登出，之後無法登入（可以再啟用）。`)) return;
  busyId.value = user.id;
  const result = await api(`/users/${user.id}`, { method: "PATCH", body: { status } });
  busyId.value = null;
  if (show(result)) await load();
}
async function sendReset(user) {
  const what = user.lastLoginAt ? "重設密碼信（30 分鐘內有效）" : "邀請信（24 小時內有效）";
  if (!window.confirm(`要寄送${what}給 ${user.email} 嗎？`)) return;
  busyId.value = user.id;
  const result = await api(`/users/${user.id}/reset`, { method: "POST" });
  busyId.value = null;
  show(result);
}
</script>

<template>
  <section class="panel editor users-panel">
    <h1>帳號管理</h1>
    <p class="muted">管理可以登入後台的人。停用的帳號會立即登出且無法登入，帳號與操作紀錄都會保留。系統至少要保留 1 位啟用中的超級管理員。</p>
    <p><button class="btn" type="button" @click="openCreate">新增帳號</button></p>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="loading" class="muted">載入中…</p>
    <ul v-else class="users-list">
      <li v-for="user in users" :key="user.id" :class="{ disabled: user.status !== 'active' }">
        <div class="users-head">
          <strong>{{ user.name || "（未命名）" }}</strong>
          <span class="role-tag">{{ ROLES[user.role] || user.role }}</span>
          <span v-if="user.status !== 'active'" class="users-flag">已停用</span>
          <span v-else-if="user.locked" class="users-flag">暫時鎖定中</span>
          <span v-if="user.id === selfId" class="users-flag self">這是你</span>
        </div>
        <p class="users-meta muted">
          {{ user.email }}・最後登入：{{ user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "尚未登入" }}
          <template v-if="user.status === 'active' && user.mustChangePassword">・首次登入需設定密碼</template>
        </p>
        <div class="users-actions">
          <button class="btn secondary" type="button" :disabled="busyId === user.id" @click="openEdit(user)">編輯</button>
          <template v-if="user.id !== selfId">
            <button v-if="user.status === 'active'" class="btn secondary" type="button" :disabled="busyId === user.id" @click="setStatus(user, 'disabled')">停用</button>
            <button v-else class="btn secondary" type="button" :disabled="busyId === user.id" @click="setStatus(user, 'active')">啟用</button>
          </template>
          <button v-if="user.status === 'active'" class="btn secondary" type="button" :disabled="busyId === user.id" @click="sendReset(user)">
            {{ user.lastLoginAt ? "寄重設信" : "重寄邀請信" }}
          </button>
        </div>
      </li>
    </ul>

    <AdminModal v-if="creating" title="新增帳號" @close="closeCreate">
      <template v-if="created">
        <p class="notice" role="status">帳號 {{ created.email }} 已建立。</p>
        <p>臨時密碼（<strong>只會顯示這一次</strong>，請複製後私下交給對方；對方第一次登入時必須改密碼）：</p>
        <p class="users-password"><code>{{ created.temporaryPassword }}</code></p>
        <p class="users-actions">
          <button class="btn secondary" type="button" @click="copyPassword">{{ copied ? "已複製" : "複製密碼" }}</button>
          <button class="btn" type="button" @click="closeCreate">完成</button>
        </p>
      </template>
      <form v-else class="form" @submit.prevent="submitCreate">
        <label>姓名<input v-model="createForm.name" type="text" maxlength="40" required /></label>
        <label>Email<input v-model="createForm.email" type="email" maxlength="254" autocomplete="off" required /></label>
        <label>
          角色
          <select v-model="createForm.role" class="users-select">
            <option v-for="r in roleOptions" :key="r.value" :value="r.value">{{ r.label }}</option>
          </select>
        </label>
        <fieldset class="users-mode">
          <legend>設定密碼的方式</legend>
          <label class="check"><input v-model="createForm.mode" type="radio" value="invite" />寄邀請信，讓對方自己設定密碼（連結 24 小時內有效）</label>
          <label class="check"><input v-model="createForm.mode" type="radio" value="password" />產生臨時密碼，由我交給對方</label>
        </fieldset>
        <p v-if="createError" class="alert" role="alert">{{ createError }}</p>
        <button class="btn" type="submit" :disabled="createBusy">{{ createBusy ? "建立中…" : "建立帳號" }}</button>
      </form>
    </AdminModal>

    <AdminModal v-if="editing" title="編輯帳號" @close="editing = null">
      <form class="form" @submit.prevent="submitEdit">
        <p class="muted">{{ editing.email }}</p>
        <label>姓名<input v-model="editForm.name" type="text" maxlength="40" required /></label>
        <label>
          角色
          <select v-model="editForm.role" class="users-select" :disabled="editing.id === selfId">
            <option v-for="r in roleOptions" :key="r.value" :value="r.value">{{ r.label }}</option>
          </select>
        </label>
        <p v-if="editing.id === selfId" class="hint">不能變更自己的角色。</p>
        <p v-if="editError" class="alert" role="alert">{{ editError }}</p>
        <button class="btn" type="submit" :disabled="editBusy">{{ editBusy ? "儲存中…" : "儲存" }}</button>
      </form>
    </AdminModal>
  </section>
</template>

<style>
.users-panel { max-width: 860px; }
.users-list { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.users-list li { display: grid; gap: 6px; padding: 12px 14px; border: 1px solid var(--a-line); border-radius: 4px; }
.users-list li.disabled { background: var(--a-soft); }
.users-list li.disabled strong { color: var(--a-muted); }
.users-list p { margin: 0; }
.users-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.users-flag { padding: 2px 8px; border: 1px solid var(--a-line); border-radius: 999px; color: var(--a-muted); font-size: 12px; }
.users-flag.self { border-color: var(--a-gold); color: var(--a-gold-dark); }
.users-meta { font-size: 13px; word-break: break-word; }
.users-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.users-actions .btn { min-height: 40px; padding: 6px 14px; }
.users-select { width: 100%; min-height: 44px; padding: 8px 10px; border: 1px solid var(--a-line); border-radius: 3px; background: #fff; color: var(--a-text); font: inherit; }
.users-mode { display: grid; gap: 8px; margin: 0; padding: 12px; border: 1px solid var(--a-line); border-radius: 4px; }
.users-mode legend { padding: 0 6px; font-size: 14px; }
.users-mode .check { align-items: flex-start; }
.users-password code { display: inline-block; padding: 8px 12px; border: 1px dashed var(--a-gold); background: #fff; font-size: 18px; letter-spacing: 0.05em; user-select: all; word-break: break-all; }
</style>
