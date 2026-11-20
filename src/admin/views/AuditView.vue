<script setup>
// M17 操作紀錄 — read-only log of who did what, filterable by person, action and date (super admin).
import { computed, onMounted, reactive, ref } from "vue";
import { api } from "../api.js";
import { formatDateTime } from "../publish.js";

const emit = defineEmits(["unauthorized"]);

const filters = reactive({ actor: "", action: "", from: "", to: "" });
const page = ref(1);
const loading = ref(true);
const error = ref("");
const entries = ref([]);
const total = ref(0);
const pageSize = ref(50);
const actors = ref([]);
const actions = ref([]);

const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));

async function load() {
  loading.value = true;
  error.value = "";
  const params = new URLSearchParams({ page: String(page.value) });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const result = await api(`/audit?${params}`);
  loading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message;
    return;
  }
  entries.value = result.data.entries;
  total.value = result.data.total;
  pageSize.value = result.data.pageSize;
  actors.value = result.data.actors;
  actions.value = result.data.actions;
}
onMounted(load);

function search() {
  if (filters.from && filters.to && filters.from > filters.to) {
    error.value = "開始日期不能晚於結束日期";
    return;
  }
  page.value = 1;
  load();
}
function reset() {
  Object.assign(filters, { actor: "", action: "", from: "", to: "" });
  search();
}
function go(to) {
  page.value = to;
  load();
}
</script>

<template>
  <section class="panel editor audit-panel">
    <h1>操作紀錄</h1>
    <p class="muted">記錄每位管理員的登入、編輯、發布、圖片與系統操作，僅供檢視，無法修改。保存期限可在「系統維護」設定。</p>

    <form class="audit-filters" @submit.prevent="search">
      <label>
        操作者
        <select v-model="filters.actor">
          <option value="">全部</option>
          <option value="system">系統自動執行</option>
          <option v-for="a in actors" :key="a.id" :value="String(a.id)">{{ a.name }}{{ a.disabled ? "（已停用）" : "" }}</option>
        </select>
      </label>
      <label>
        動作
        <select v-model="filters.action">
          <option value="">全部</option>
          <option v-for="a in actions" :key="a.value" :value="a.value">{{ a.label }}</option>
        </select>
      </label>
      <label>
        開始日期
        <input v-model="filters.from" type="date" />
      </label>
      <label>
        結束日期
        <input v-model="filters.to" type="date" />
      </label>
      <div class="audit-filter-actions">
        <button class="btn" type="submit" :disabled="loading">查詢</button>
        <button class="btn secondary" type="button" :disabled="loading" @click="reset">清除條件</button>
      </div>
    </form>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">載入中…</p>
    <template v-else-if="!error">
      <p class="muted audit-count">共 {{ total }} 筆<template v-if="pages > 1">，第 {{ page }} / {{ pages }} 頁</template></p>
      <p v-if="!entries.length" class="muted">沒有符合條件的紀錄。</p>
      <ul v-else class="audit-list">
        <li v-for="entry in entries" :key="entry.id">
          <div class="audit-head">
            <span class="audit-action">{{ entry.actionLabel }}</span>
            <span class="muted">{{ formatDateTime(entry.at) }}</span>
          </div>
          <p class="audit-meta muted">
            {{ entry.actor ? entry.actor.name : "系統自動執行" }}<template v-if="entry.target">・對象：{{ entry.target }}</template><template v-if="entry.ip">・IP：{{ entry.ip }}</template>
          </p>
          <p v-if="entry.summary" class="audit-summary">{{ entry.summary }}</p>
        </li>
      </ul>
      <nav v-if="pages > 1" class="audit-pager" aria-label="分頁">
        <button class="btn secondary" type="button" :disabled="page <= 1" @click="go(page - 1)">上一頁</button>
        <button class="btn secondary" type="button" :disabled="page >= pages" @click="go(page + 1)">下一頁</button>
      </nav>
    </template>
  </section>
</template>

<style>
.audit-panel { max-width: 960px; }
.audit-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; align-items: end; margin: 16px 0; }
.audit-filters label { display: grid; gap: 6px; font-size: 14px; }
.audit-filters select, .audit-filters input { min-height: 40px; padding: 8px 10px; border: 1px solid var(--a-line); border-radius: 3px; background: #fff; color: var(--a-text); font: inherit; min-width: 0; }
.audit-filter-actions { grid-column: 1 / -1; display: flex; gap: 8px; flex-wrap: wrap; }
.audit-count { margin: 0 0 8px; font-size: 14px; }
.audit-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.audit-list li { padding: 10px 14px; border: 1px solid var(--a-line); border-radius: 4px; }
.audit-list p { margin: 0; }
.audit-head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.audit-action { color: var(--a-gold-dark); }
.audit-head .muted, .audit-meta { font-size: 13px; }
.audit-meta, .audit-summary { word-break: break-word; }
.audit-summary { margin-top: 4px !important; white-space: pre-wrap; }
.audit-pager { display: flex; gap: 8px; margin-top: 12px; }
@media (max-width: 700px) {
  .audit-filters { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 420px) {
  .audit-filters { grid-template-columns: 1fr; }
}
</style>
