<script setup>
// M18 系統維護 (super admin): system info, retention settings, manual maintenance, content backup export / import.
// Import only writes drafts: choose file → preview differences → apply → review on the publish screen.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { api } from "../api.js";
import { deployStatusLabel, formatDateTime, notifyDraftsChanged } from "../publish.js";
import { setUnsavedGuard } from "../unsaved.js";

const emit = defineEmits(["unauthorized"]);

const loading = ref(true);
const loadError = ref("");
const info = ref(null);

const retention = reactive({ inquiryMonths: 12, auditDays: 365 });
const savedRetention = ref({ inquiryMonths: 12, auditDays: 365 });
const savingRetention = ref(false);
const retentionMessage = ref("");
const retentionError = ref("");
const retentionDirty = computed(
  () => retention.inquiryMonths !== savedRetention.value.inquiryMonths || retention.auditDays !== savedRetention.value.auditDays,
);

const running = ref(false);
const maintenanceMessage = ref("");
const maintenanceError = ref("");

const importFile = ref(null); // parsed JSON
const importName = ref("");
const importPreview = ref(null); // { modules, changedCount, revisions }
const importIssues = ref([]);
const importError = ref("");
const importMessage = ref("");
const importBusy = ref(false);
const fileInput = ref(null);

const handle = (result) => {
  if (result.status === 401) {
    emit("unauthorized");
    return false;
  }
  return true;
};

async function load() {
  loading.value = true;
  loadError.value = "";
  const result = await api("/system");
  loading.value = false;
  if (!handle(result)) return;
  if (!result.ok) {
    loadError.value = result.data.message;
    return;
  }
  info.value = result.data;
  savedRetention.value = { ...result.data.retention };
  Object.assign(retention, result.data.retention);
}

let unregister = null;
onMounted(() => {
  unregister = setUnsavedGuard(() => retentionDirty.value);
  load();
});
onBeforeUnmount(() => unregister?.());

const formatBytes = (bytes) => {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const COUNT_LABELS = {
  media: "回收區圖片",
  auditLog: "操作紀錄",
  loginAttempts: "登入嘗試紀錄",
  sessions: "過期的登入狀態",
  passwordResets: "重設密碼連結",
  inquiries: "已結案詢問",
};
const lastCounts = computed(() => {
  const counts = info.value?.maintenance?.lastResult?.counts;
  return counts ? Object.entries(COUNT_LABELS).map(([key, label]) => ({ key, label, count: counts[key] ?? 0 })) : [];
});

async function saveRetention() {
  retentionMessage.value = "";
  retentionError.value = "";
  const limits = info.value.retentionLimits;
  for (const [name, label] of [
    ["inquiryMonths", "詢問紀錄保存月數"],
    ["auditDays", "操作紀錄保存天數"],
  ]) {
    const value = retention[name];
    if (!Number.isInteger(value) || value < limits[name].min || value > limits[name].max) {
      retentionError.value = `${label}請填 ${limits[name].min}～${limits[name].max} 的整數`;
      return;
    }
  }
  savingRetention.value = true;
  const result = await api("/system/settings", { method: "PUT", body: { inquiryMonths: retention.inquiryMonths, auditDays: retention.auditDays } });
  savingRetention.value = false;
  if (!handle(result)) return;
  if (!result.ok) {
    retentionError.value = result.data.message;
    return;
  }
  savedRetention.value = { ...result.data.retention };
  Object.assign(retention, result.data.retention);
  retentionMessage.value = result.data.message;
}

async function runMaintenance() {
  const ok = window.confirm(
    "確定要立即執行系統維護嗎？\n\n會永久刪除：回收區超過 30 天的圖片、超過保存期限的操作紀錄與已結案詢問、30 天前的登入嘗試紀錄、過期的登入狀態與重設密碼連結。刪除後無法復原。",
  );
  if (!ok) return;
  running.value = true;
  maintenanceMessage.value = "";
  maintenanceError.value = "";
  const result = await api("/system/maintenance", { method: "POST", body: {} });
  running.value = false;
  if (!handle(result)) return;
  if (!result.ok) {
    maintenanceError.value = result.data.message;
    return;
  }
  maintenanceMessage.value = result.data.message;
  await load();
}

function resetImport() {
  importFile.value = null;
  importName.value = "";
  importPreview.value = null;
  importIssues.value = [];
  if (fileInput.value) fileInput.value.value = "";
}

async function onFileChosen(event) {
  importError.value = "";
  importMessage.value = "";
  importIssues.value = [];
  importPreview.value = null;
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    importError.value = "檔案超過 5MB，無法匯入";
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    importError.value = "檔案無法讀取，請選擇「下載全站內容備份」產生的 .json 檔";
    return;
  }
  importFile.value = parsed;
  importName.value = file.name;
  await preview();
}

async function preview() {
  importBusy.value = true;
  const result = await api("/system/import", { method: "POST", body: { mode: "preview", file: importFile.value } });
  importBusy.value = false;
  if (!handle(result)) return;
  if (!result.ok) {
    importError.value = result.data.message;
    importIssues.value = result.data.issues || [];
    return;
  }
  importPreview.value = result.data;
}

async function applyImport() {
  const ok = window.confirm(
    `確定要把「${importName.value}」匯入為草稿嗎？\n\n列出的 ${importPreview.value.changedCount} 個模組的草稿會換成檔案裡的內容。網站不會馬上改變，要再按「發布」才會更新。`,
  );
  if (!ok) return;
  importBusy.value = true;
  importError.value = "";
  const result = await api("/system/import", {
    method: "POST",
    body: { mode: "apply", file: importFile.value, revisions: importPreview.value.revisions },
  });
  importBusy.value = false;
  if (!handle(result)) return;
  if (!result.ok) {
    importError.value = result.data.message;
    if (result.status === 409) importPreview.value = null;
    return;
  }
  importMessage.value = result.data.message;
  resetImport();
  notifyDraftsChanged();
}
</script>

<template>
  <section class="panel editor system-panel">
    <h1>系統維護</h1>

    <p v-if="loading" class="muted">載入中…</p>
    <p v-else-if="loadError" class="alert" role="alert">{{ loadError }} <button type="button" class="link-button" @click="load">重試</button></p>
    <template v-else-if="info">
      <section class="system-section">
        <h2>系統資訊</h2>
        <dl class="dash-facts">
          <dt>目前線上版本</dt>
          <dd v-if="info.live">
            第 {{ info.live.id }} 版・{{ formatDateTime(info.live.publishedAt) }}<template v-if="info.live.publishedBy">・{{ info.live.publishedBy.name }}</template>・{{
              deployStatusLabel(info.live.deployStatus)
            }}
          </dd>
          <dd v-else>尚未發布，網站顯示初始內容</dd>
          <dt>媒體庫用量</dt>
          <dd>
            {{ info.media.count }} 張・{{ formatBytes(info.media.bytes) }}<template v-if="info.media.trashedCount">（回收區另有 {{ info.media.trashedCount }} 張・{{ formatBytes(info.media.trashedBytes) }}）</template>
          </dd>
        </dl>
        <p class="muted system-note">需要重新部署時，請到<a href="#/m/publish">發布頁</a>操作。</p>
        <table class="system-table">
          <caption>資料筆數</caption>
          <tbody>
            <tr v-for="row in info.tables" :key="row.key">
              <th scope="row">{{ row.label }}</th>
              <td>{{ row.count }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="system-section">
        <h2>資料保存期限</h2>
        <form class="form system-form" @submit.prevent="saveRetention">
          <label>
            詢問紀錄：結案後保存幾個月（{{ info.retentionLimits.inquiryMonths.min }}～{{ info.retentionLimits.inquiryMonths.max }}）
            <input v-model.number="retention.inquiryMonths" type="number" inputmode="numeric" :min="info.retentionLimits.inquiryMonths.min" :max="info.retentionLimits.inquiryMonths.max" step="1" required />
          </label>
          <label>
            操作紀錄：保存幾天（{{ info.retentionLimits.auditDays.min }}～{{ info.retentionLimits.auditDays.max }}）
            <input v-model.number="retention.auditDays" type="number" inputmode="numeric" :min="info.retentionLimits.auditDays.min" :max="info.retentionLimits.auditDays.max" step="1" required />
          </label>
          <p class="hint">超過期限的資料會在每日維護時永久刪除。</p>
          <p v-if="retentionError" class="alert" role="alert">{{ retentionError }}</p>
          <p v-if="retentionMessage" class="notice" role="status">{{ retentionMessage }}</p>
          <button class="btn" type="submit" :disabled="savingRetention || !retentionDirty">{{ savingRetention ? "儲存中…" : "儲存保存期限" }}</button>
        </form>
      </section>

      <section class="system-section">
        <h2>定期清理</h2>
        <p>每天第一次有人使用後台時，系統會自動清理一次過期資料。</p>
        <p class="muted">
          上次執行：{{ info.maintenance.lastRunAt ? formatDateTime(info.maintenance.lastRunAt) : "尚未執行" }}<template v-if="info.maintenance.lastResult?.manual">（手動）</template>
        </p>
        <ul v-if="lastCounts.length" class="system-counts">
          <li v-for="item in lastCounts" :key="item.key">{{ item.label }}：刪除 {{ item.count }} 筆</li>
        </ul>
        <p v-if="maintenanceError" class="alert" role="alert">{{ maintenanceError }}</p>
        <p v-if="maintenanceMessage" class="notice" role="status">{{ maintenanceMessage }}</p>
        <button class="btn secondary" type="button" :disabled="running" @click="runMaintenance">{{ running ? "執行中…" : "立即執行清理" }}</button>
      </section>

      <section class="system-section">
        <h2>內容備份</h2>
        <p>下載目前線上內容與所有草稿，存成一個檔案。</p>
        <a class="btn" href="/api/admin/system/export" download>下載全站內容備份</a>

        <h3>從備份匯入為草稿</h3>
        <p class="muted">匯入只會改草稿，不會直接改網站；確認差異後再到發布頁發布。</p>
        <label class="system-file">
          選擇備份檔（.json）
          <input ref="fileInput" type="file" accept=".json,application/json" :disabled="importBusy" @change="onFileChosen" />
        </label>
        <p v-if="importError" class="alert" role="alert">{{ importError }}</p>
        <ul v-if="importIssues.length" class="system-issues">
          <li v-for="(issue, i) in importIssues" :key="i">{{ issue.path || "整份檔案" }}：{{ issue.message }}</li>
        </ul>
        <div v-if="importMessage" class="notice restore-notice" role="status">
          <p>{{ importMessage }}</p>
          <a class="btn" href="#/m/publish">前往發布頁檢查修改</a>
        </div>
        <p v-if="importBusy" class="muted">處理中…</p>

        <template v-if="importPreview">
          <p v-if="!importPreview.changedCount" class="notice">「{{ importName }}」的內容與目前草稿相同，不需要匯入。</p>
          <template v-else>
            <p>與目前草稿相比，有 {{ importPreview.changedCount }} 個模組不同：</p>
            <div v-for="mod in importPreview.modules" :key="mod.module" class="diff-module">
              <h3>{{ mod.moduleLabel }}（{{ mod.changes.length }} 處）</h3>
              <ul class="diff-list">
                <li v-for="change in mod.changes" :key="change.path + change.kind">
                  <p class="diff-label">
                    {{ change.label }}
                    <span v-if="change.kind === 'added'" class="badge on">新增</span>
                    <span v-else-if="change.kind === 'removed'" class="badge">刪除</span>
                    <span v-else-if="change.kind === 'order'" class="badge">順序</span>
                  </p>
                  <div class="diff-values">
                    <p v-if="change.kind !== 'added'" class="diff-old"><span class="sr-only">目前草稿：</span>{{ change.old }}</p>
                    <p v-if="change.kind !== 'removed'" class="diff-new"><span class="sr-only">匯入後：</span>{{ change.new }}</p>
                  </div>
                </li>
              </ul>
            </div>
            <div class="system-actions">
              <button class="btn" type="button" :disabled="importBusy" @click="applyImport">套用到草稿</button>
              <button class="btn secondary" type="button" :disabled="importBusy" @click="resetImport">取消</button>
            </div>
          </template>
        </template>
      </section>
    </template>
  </section>
</template>

<style>
.system-panel { max-width: 860px; }
.system-section { display: grid; gap: 10px; padding: 18px 0; border-top: 1px solid var(--a-line); }
.system-section:first-of-type { border-top: 0; padding-top: 4px; }
.system-section h2 { margin: 0; color: var(--a-gold-dark); font-size: 18px; font-weight: 500; }
.system-section h3 { margin: 10px 0 0; font-size: 16px; font-weight: 500; }
.system-section p { margin: 0; }
.system-section > .btn, .system-actions .btn { justify-self: start; text-decoration: none; }
.system-note { font-size: 14px; }
.system-table { width: 100%; max-width: 420px; border-collapse: collapse; font-size: 14px; }
.system-table caption { margin-bottom: 6px; color: var(--a-muted); text-align: left; }
.system-table th, .system-table td { padding: 6px 8px; border-bottom: 1px solid var(--a-line); text-align: left; font-weight: 400; }
.system-table td { text-align: right; }
.system-form { max-width: 420px; }
.system-form input[type="number"] { width: 100%; padding: 10px 12px; border: 1px solid var(--a-line); border-radius: 3px; background: #fff; color: var(--a-text); font: inherit; }
.system-form .btn { justify-self: start; }
.system-counts, .system-issues { margin: 0; padding-left: 20px; font-size: 14px; }
.system-issues { color: var(--a-danger); word-break: break-word; }
.system-file { display: grid; gap: 6px; font-size: 14px; }
.system-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
</style>
