<script setup>
// M16 版本紀錄 — published versions (newest 50); "還原為草稿" copies one into the drafts, then review and publish.
import { onMounted, ref } from "vue";
import { api } from "../api.js";
import { deployStatusLabel, formatDateTime, notifyDraftsChanged } from "../publish.js";

const props = defineProps({ canEditFormText: { type: Boolean, default: false } });
const emit = defineEmits(["unauthorized"]);

const loading = ref(true);
const loadError = ref("");
const versions = ref([]);
const restoringId = ref(null);
const error = ref("");
const restored = ref(null); // { id, message }

async function load() {
  loading.value = true;
  loadError.value = "";
  const result = await api("/versions");
  loading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) loadError.value = result.data.message;
  else versions.value = result.data.versions;
}
onMounted(load);

async function restore(version) {
  const ok = window.confirm(
    `確定要把第 ${version.id} 版（${formatDateTime(version.publishedAt)}）還原為草稿嗎？\n\n所有模組的草稿會換成這一版的內容，目前尚未發布的草稿修改會被取代。網站不會馬上改變，要再按「發布」才會更新。${
      props.canEditFormText ? "" : "\n\n「表單文字」只有超級管理員能修改，不在這次還原範圍內。"
    }`,
  );
  if (!ok) return;
  restoringId.value = version.id;
  error.value = "";
  restored.value = null;
  const result = await api(`/versions/${version.id}/restore`, { method: "POST", body: {} });
  restoringId.value = null;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message;
    return;
  }
  restored.value = { id: version.id, message: result.data.message, changed: result.data.restoredModules.length > 0 };
  notifyDraftsChanged();
}
</script>

<template>
  <section class="panel editor versions-panel">
    <h1>版本紀錄</h1>
    <p class="muted">每次發布會留下一個版本，保留最近 50 個。還原只會改草稿，檢查差異後再發布，網站才會更新。</p>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <div v-if="restored" class="notice restore-notice" role="status">
      <p>{{ restored.message }}</p>
      <a v-if="restored.changed" class="btn" href="#/m/publish">前往發布頁檢查修改並發布</a>
    </div>

    <p v-if="loading" class="muted">載入中…</p>
    <p v-else-if="loadError" class="alert" role="alert">{{ loadError }} <button type="button" class="link-button" @click="load">重試</button></p>
    <p v-else-if="!versions.length" class="muted">還沒有發布過任何版本。</p>
    <ul v-else class="version-list">
      <li v-for="(version, index) in versions" :key="version.id">
        <div class="version-info">
          <p class="version-title">
            第 {{ version.id }} 版
            <span v-if="index === 0" class="badge on">目前線上</span>
          </p>
          <p class="muted">
            {{ formatDateTime(version.publishedAt) }}<template v-if="version.publishedBy">・{{ version.publishedBy.name }}</template>・{{
              deployStatusLabel(version.deployStatus)
            }}
          </p>
          <p v-if="version.summary" class="version-summary">{{ version.summary }}</p>
        </div>
        <button type="button" class="btn secondary" :disabled="restoringId !== null" @click="restore(version)">
          {{ restoringId === version.id ? "還原中…" : "還原為草稿" }}
        </button>
      </li>
    </ul>
  </section>
</template>

<style>
.restore-notice { display: grid; gap: 10px; margin: 12px 0; }
.restore-notice p { margin: 0; }
.restore-notice .btn { justify-self: start; text-decoration: none; }
.version-list { display: grid; gap: 8px; margin: 16px 0 0; padding: 0; list-style: none; }
.version-list li { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--a-line); border-radius: 4px; }
.version-info { flex: 1; min-width: 0; }
.version-info p { margin: 0; }
.version-title { display: flex; align-items: center; gap: 8px; }
.version-info .muted { font-size: 13px; }
.version-summary { margin-top: 4px !important; white-space: pre-wrap; word-break: break-word; }
@media (max-width: 600px) {
  .version-list li { flex-direction: column; align-items: stretch; }
}
</style>
