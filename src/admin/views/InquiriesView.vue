<script setup>
// M15 詢問紀錄 — list with filters (status, service, dates, keyword), 20 per page; detail with status flow,
// internal notes and status history. Delete / CSV export only for roles that may (the API enforces it).
// All visitor text is rendered as plain text (mustache), never as HTML.
import { computed, onMounted, reactive, ref } from "vue";
import { api } from "../api.js";
import AdminModal from "../components/AdminModal.vue";
import { formatDateTime } from "../publish.js";
import { INQUIRY_STATUSES } from "../../lib/admin/inquiry-status.js";

const props = defineProps({ me: { type: Object, required: true } });
const emit = defineEmits(["unauthorized"]);

// AdminLayout refreshes the sidebar badge on this event.
const notifyChanged = () => window.dispatchEvent(new Event("admin:inquiries-changed"));

const canUpdate = computed(() => props.me.permissions.includes("inquiries.update"));
const canDelete = computed(() => props.me.permissions.includes("inquiries.delete"));
const canExport = computed(() => props.me.permissions.includes("inquiries.export"));

const filters = reactive({ status: "", service: "", from: "", to: "", q: "" });
const applied = ref({});
const page = ref(1);
const loading = ref(true);
const error = ref("");
const items = ref([]);
const total = ref(0);
const pageSize = ref(20);
const services = ref([]);
const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));

const queryString = (withPage) => {
  const params = new URLSearchParams();
  if (withPage) params.set("page", String(page.value));
  for (const [key, value] of Object.entries(applied.value)) if (value) params.set(key, value);
  return params.toString();
};
const exportHref = computed(() => `/api/admin/inquiries/export.csv?${queryString(false)}`);

async function load() {
  loading.value = true;
  error.value = "";
  const result = await api(`/inquiries?${queryString(true)}`);
  loading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message;
    return;
  }
  items.value = result.data.items;
  total.value = result.data.total;
  pageSize.value = result.data.pageSize;
  services.value = result.data.services;
}
onMounted(load);

function search() {
  if (filters.from && filters.to && filters.from > filters.to) {
    error.value = "開始日期不能晚於結束日期";
    return;
  }
  applied.value = { ...filters, q: filters.q.trim() };
  page.value = 1;
  load();
}
function reset() {
  Object.assign(filters, { status: "", service: "", from: "", to: "", q: "" });
  search();
}
function go(to) {
  page.value = to;
  load();
}

// ---------- detail ----------
const detail = ref(null); // { inquiry, notes, events }
const detailLoading = ref(false);
const detailError = ref("");
const detailNotice = ref("");
const noteText = ref("");
const busy = ref(false);

async function open(id) {
  detail.value = { inquiry: null, notes: [], events: [] };
  detailLoading.value = true;
  detailError.value = detailNotice.value = "";
  noteText.value = "";
  const result = await api(`/inquiries/${id}`);
  detailLoading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    detailError.value = result.data.message;
    return;
  }
  detail.value = result.data;
}
function close() {
  if (noteText.value.trim() && !window.confirm("備註還沒送出，確定要關閉嗎？")) return;
  detail.value = null;
  load();
}

async function changeStatus(to) {
  const inquiry = detail.value.inquiry;
  if (!window.confirm(`確定要把狀態改為「${INQUIRY_STATUSES[to]}」嗎？`)) return;
  busy.value = true;
  detailError.value = detailNotice.value = "";
  const result = await api(`/inquiries/${inquiry.id}`, { method: "PATCH", body: { status: to, from: inquiry.status } });
  busy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    detailError.value = result.data.message;
    return;
  }
  detail.value = { inquiry: result.data.inquiry, notes: result.data.notes, events: result.data.events };
  detailNotice.value = result.data.message;
  notifyChanged();
}

async function addNote() {
  const body = noteText.value.trim();
  if (!body) return;
  busy.value = true;
  detailError.value = detailNotice.value = "";
  const result = await api(`/inquiries/${detail.value.inquiry.id}/notes`, { method: "POST", body: { body } });
  busy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    detailError.value = result.data.message;
    return;
  }
  detail.value.notes.push(result.data.note);
  noteText.value = "";
  detailNotice.value = result.data.message;
}

async function remove() {
  const inquiry = detail.value.inquiry;
  if (!window.confirm(`確定要永久刪除「${inquiry.name}」的這筆詢問嗎？備註與狀態紀錄會一起刪除，無法復原。`)) return;
  if (!window.confirm("再確認一次：刪除後無法復原。確定刪除？")) return;
  busy.value = true;
  const result = await api(`/inquiries/${inquiry.id}`, { method: "DELETE" });
  busy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    detailError.value = result.data.message;
    return;
  }
  noteText.value = "";
  detail.value = null;
  notifyChanged();
  load();
}
</script>

<template>
  <section class="panel editor inquiries-panel">
    <h1>詢問紀錄</h1>
    <p class="muted">網站聯絡表單送出的詢問。結案（已結案／無後續）後依「系統維護」設定的期限自動刪除。</p>

    <form class="inq-filters" @submit.prevent="search">
      <label>
        狀態
        <select v-model="filters.status">
          <option value="">全部</option>
          <option value="open">未結案</option>
          <option v-for="(label, value) in INQUIRY_STATUSES" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label>
        服務
        <select v-model="filters.service">
          <option value="">全部</option>
          <option v-for="s in services" :key="s" :value="s">{{ s }}</option>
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
      <label class="inq-q">
        關鍵字
        <input v-model="filters.q" type="search" maxlength="100" placeholder="稱呼、聯絡資料或內容" />
      </label>
      <div class="inq-filter-actions">
        <button class="btn" type="submit" :disabled="loading">查詢</button>
        <button class="btn secondary" type="button" :disabled="loading" @click="reset">清除條件</button>
        <a v-if="canExport" class="btn secondary" :href="exportHref" download>匯出 CSV</a>
      </div>
    </form>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">載入中…</p>
    <template v-else-if="!error">
      <p class="muted inq-count">共 {{ total }} 筆<template v-if="pages > 1">，第 {{ page }} / {{ pages }} 頁</template></p>
      <p v-if="!items.length" class="muted">沒有符合條件的詢問。</p>
      <ul v-else class="inq-list">
        <li v-for="item in items" :key="item.id">
          <button type="button" class="inq-row" :class="{ unread: item.status === 'new' }" @click="open(item.id)">
            <span class="inq-row-head">
              <span class="inq-name">{{ item.name }}</span>
              <span class="inq-status" :data-status="item.status">{{ item.statusLabel }}</span>
            </span>
            <span class="inq-meta muted">
              {{ formatDateTime(item.createdAt) }}・{{ item.service }}・{{ item.contactMethod }}<template v-if="!item.emailSent">・<span class="inq-warn">通知信未寄出</span></template>
            </span>
          </button>
        </li>
      </ul>
      <nav v-if="pages > 1" class="audit-pager" aria-label="分頁">
        <button class="btn secondary" type="button" :disabled="page <= 1" @click="go(page - 1)">上一頁</button>
        <button class="btn secondary" type="button" :disabled="page >= pages" @click="go(page + 1)">下一頁</button>
      </nav>
    </template>

    <AdminModal v-if="detail" title="詢問詳情" wide @close="close">
      <p v-if="detailLoading" class="muted">載入中…</p>
      <p v-if="detailError" class="alert" role="alert">{{ detailError }}</p>
      <template v-if="detail.inquiry">
        <p v-if="detailNotice" class="notice" role="status">{{ detailNotice }}</p>
        <dl class="inq-facts">
          <dt>送出時間</dt>
          <dd>{{ formatDateTime(detail.inquiry.createdAt) }}</dd>
          <dt>稱呼</dt>
          <dd>{{ detail.inquiry.name }}</dd>
          <dt>想詢問的服務</dt>
          <dd>{{ detail.inquiry.service }}</dd>
          <dt>偏好的聯絡方式</dt>
          <dd>{{ detail.inquiry.contactMethod }}</dd>
          <dt>聯絡資料</dt>
          <dd>{{ detail.inquiry.contactValue }}</dd>
          <dt>想聊的方向</dt>
          <dd class="inq-message">{{ detail.inquiry.message || "（未填寫）" }}</dd>
          <dt>通知信</dt>
          <dd>{{ detail.inquiry.emailSent ? "已寄出" : "未寄出（寄信失敗，請直接在這裡處理）" }}</dd>
          <dt>狀態</dt>
          <dd>
            <span class="inq-status" :data-status="detail.inquiry.status">{{ detail.inquiry.statusLabel }}</span>
            <template v-if="detail.inquiry.closedAt">（結案於 {{ formatDateTime(detail.inquiry.closedAt) }}）</template>
          </dd>
        </dl>

        <div v-if="canUpdate && detail.inquiry.nextStatuses.length" class="inq-actions">
          <span class="muted">改為：</span>
          <button
            v-for="to in detail.inquiry.nextStatuses"
            :key="to"
            type="button"
            class="btn secondary"
            :disabled="busy"
            @click="changeStatus(to)"
          >
            {{ INQUIRY_STATUSES[to] }}
          </button>
        </div>

        <h3 class="inq-sub">內部備註</h3>
        <p v-if="!detail.notes.length" class="muted">還沒有備註。</p>
        <ul v-else class="inq-notes">
          <li v-for="note in detail.notes" :key="note.id">
            <p class="inq-note-meta muted">{{ note.author ? note.author.name : "（帳號已移除）" }}・{{ formatDateTime(note.createdAt) }}</p>
            <p class="inq-note-body">{{ note.body }}</p>
          </li>
        </ul>
        <form v-if="canUpdate" class="inq-note-form" @submit.prevent="addNote">
          <label class="sr-only" for="inq-note">新增備註</label>
          <textarea id="inq-note" v-model="noteText" rows="3" maxlength="1000" placeholder="新增內部備註（訪客看不到）"></textarea>
          <div class="inq-note-foot">
            <span class="muted">{{ noteText.length }} / 1000</span>
            <button class="btn" type="submit" :disabled="busy || !noteText.trim()">新增備註</button>
          </div>
        </form>

        <h3 class="inq-sub">狀態紀錄</h3>
        <ul class="inq-events">
          <li>
            <span>{{ formatDateTime(detail.inquiry.createdAt) }}</span>
            <span>網站表單送出（新詢問）</span>
          </li>
          <li v-for="event in detail.events" :key="event.id">
            <span>{{ formatDateTime(event.at) }}</span>
            <span>{{ event.actor ? event.actor.name : "系統" }}：{{ event.fromLabel }} → {{ event.toLabel }}</span>
          </li>
        </ul>

        <div v-if="canDelete" class="inq-danger">
          <button type="button" class="btn secondary danger" :disabled="busy" @click="remove">刪除這筆詢問</button>
        </div>
      </template>
    </AdminModal>
  </section>
</template>

<style>
.inquiries-panel { max-width: 960px; }
.inq-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; align-items: end; margin: 16px 0; }
.inq-filters label { display: grid; gap: 6px; font-size: 14px; }
.inq-filters select, .inq-filters input { min-height: 40px; padding: 8px 10px; border: 1px solid var(--a-line); border-radius: 3px; background: #fff; color: var(--a-text); font: inherit; min-width: 0; }
.inq-q { grid-column: 1 / -1; }
.inq-filter-actions { grid-column: 1 / -1; display: flex; gap: 8px; flex-wrap: wrap; }
.inq-filter-actions a.btn { display: inline-flex; align-items: center; text-decoration: none; }
.inq-count { margin: 0 0 8px; font-size: 14px; }
.inq-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.inq-row { display: grid; gap: 4px; width: 100%; padding: 10px 14px; border: 1px solid var(--a-line); border-radius: 4px; background: #fff; color: var(--a-text); font: inherit; text-align: left; cursor: pointer; }
.inq-row:hover { border-color: var(--a-gold); }
.inq-row.unread { box-shadow: inset 3px 0 0 var(--a-gold); }
.inq-row-head { display: flex; justify-content: space-between; gap: 12px; }
.inq-name { font-weight: 600; word-break: break-word; }
.inq-meta { font-size: 13px; word-break: break-word; }
.inq-warn { color: var(--a-danger); }
.inq-status { flex: none; padding: 1px 8px; border: 1px solid var(--a-line); border-radius: 999px; font-size: 12px; }
.inq-status[data-status="new"] { border-color: var(--a-gold); color: var(--a-gold-dark); background: rgba(189, 146, 82, 0.1); }
.inq-status[data-status="closed"], .inq-status[data-status="no_follow_up"] { color: var(--a-muted); }
.inq-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 16px; margin: 0; }
.inq-facts dt { color: var(--a-muted); font-size: 14px; }
.inq-facts dd { margin: 0; word-break: break-word; }
.inq-message { white-space: pre-wrap; }
.inq-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.inq-sub { margin: 8px 0 0; color: var(--a-gold-dark); font-size: 16px; font-weight: 500; }
.inq-notes, .inq-events { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.inq-notes li { padding: 8px 12px; border: 1px solid var(--a-line); border-radius: 4px; }
.inq-notes p { margin: 0; }
.inq-note-meta { font-size: 13px; }
.inq-note-body { white-space: pre-wrap; word-break: break-word; }
.inq-note-form { display: grid; gap: 6px; }
.inq-note-form textarea { width: 100%; padding: 10px 12px; border: 1px solid var(--a-line); border-radius: 3px; font: inherit; line-height: 1.6; resize: vertical; }
.inq-note-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
.inq-events li { display: flex; gap: 12px; flex-wrap: wrap; font-size: 14px; }
.inq-events li span:first-child { color: var(--a-muted); }
.inq-danger { padding-top: 12px; border-top: 1px solid var(--a-line); }
.btn.danger { border-color: var(--a-danger); color: var(--a-danger); }
@media (max-width: 700px) {
  .inq-filters { grid-template-columns: 1fr 1fr; }
  .inq-facts { grid-template-columns: 1fr; gap: 2px; }
  .inq-facts dd { margin-bottom: 8px; }
}
@media (max-width: 420px) {
  .inq-filters { grid-template-columns: 1fr; }
}
</style>
