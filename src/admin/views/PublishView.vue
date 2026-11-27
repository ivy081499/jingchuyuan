<script setup>
// M16 發布 — changes since the live version, optional summary, publish, deploy status (polled while deploying).
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../api.js";
import { deployFailed, deployStatusLabel, formatDateTime, notifyDraftsChanged } from "../publish.js";

const props = defineProps({ isSuperAdmin: { type: Boolean, default: false } });
const emit = defineEmits(["unauthorized"]);

const POLL_MS = 10000;
const loading = ref(true);
const loadError = ref("");
const modules = ref([]);
const deploy = ref(null);
const summary = ref("");
const publishing = ref(false);
const redeploying = ref(false);
const error = ref("");
const issues = ref([]);
const notice = ref("");

const latest = computed(() => deploy.value?.latest || null);
const inProgress = computed(() => Boolean(deploy.value?.inProgress));
const failed = computed(() => deployFailed(latest.value));
const changeCount = computed(() => modules.value.reduce((n, mod) => n + mod.changes.length, 0));
// The very first publish is allowed without changes (it records the current content as version 1).
const canPublish = computed(() => !publishing.value && !inProgress.value && (modules.value.length > 0 || !latest.value));

async function loadDiff() {
  const result = await api("/diff");
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) throw new Error(result.data.message);
  modules.value = result.data.modules;
}

let timer = null;
async function loadStatus() {
  const result = await api("/deploy-status");
  if (result.status === 401) return emit("unauthorized");
  if (result.ok) deploy.value = result.data;
  clearTimeout(timer);
  if (deploy.value?.inProgress) timer = setTimeout(loadStatus, POLL_MS);
}

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    await Promise.all([loadDiff(), loadStatus()]);
  } catch (e) {
    loadError.value = e.message;
  }
  loading.value = false;
}
onMounted(load);
onBeforeUnmount(() => clearTimeout(timer));

async function publish() {
  if (!canPublish.value) return;
  if (!window.confirm("確定要發布嗎？所有草稿會一起成為網站的新版本，網站會在幾分鐘內更新。")) return;
  publishing.value = true;
  error.value = notice.value = "";
  issues.value = [];
  const result = await api("/publish", { method: "POST", body: { summary: summary.value } });
  publishing.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message;
    issues.value = result.data.issues || [];
    await loadStatus();
    return;
  }
  notice.value = result.data.message;
  summary.value = "";
  notifyDraftsChanged();
  await Promise.all([loadDiff().catch(() => {}), loadStatus()]);
}

async function redeploy() {
  if (!window.confirm("確定要重新部署目前的線上版本嗎？內容不會改變。")) return;
  redeploying.value = true;
  error.value = notice.value = "";
  const result = await api("/redeploy", { method: "POST", body: {} });
  redeploying.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (result.ok) notice.value = result.data.message;
  else error.value = result.data.message;
  await loadStatus();
}
</script>

<template>
  <section class="panel editor publish-panel">
    <h1>發布</h1>
    <p class="muted">儲存的草稿不會出現在網站上；確認下面的修改後按「發布」，網站才會更新。所有模組的草稿會一起發布。</p>

    <p v-if="loading" class="muted">載入中…</p>
    <p v-else-if="loadError" class="alert" role="alert">{{ loadError }} <button type="button" class="link-button" @click="load">重試</button></p>
    <template v-else>
      <div class="deploy-card">
        <template v-if="latest">
          <p>
            {{ failed ? "最新發布" : "目前線上" }}：第 {{ latest.id }} 版，{{ formatDateTime(latest.publishedAt) }}
            <template v-if="latest.publishedBy">，{{ latest.publishedBy.name }}</template>
          </p>
          <p v-if="failed" class="alert" role="alert">
            第 {{ latest.id }} 版尚未上線，網站仍是上一次部署成功的內容。請按「重新部署」再試一次；仍失敗請通知超級管理員。
          </p>
          <p>
            部署狀態：<strong :class="['deploy-status', latest.deployStatus]">{{ deployStatusLabel(latest.deployStatus) }}</strong>
            <span v-if="inProgress" class="muted">（每 10 秒自動更新）</span>
          </p>
          <p v-if="deploy && !deploy.configured" class="hint">尚未設定部署狀態查詢，部署結果請到 Cloudflare 控制台確認。</p>
        </template>
        <p v-else>還沒有發布過。第一次發布會把目前的內容存成第 1 版。</p>
        <button v-if="(props.isSuperAdmin || failed) && latest" type="button" class="btn secondary" :disabled="redeploying || inProgress" @click="redeploy">
          {{ redeploying ? "處理中…" : "重新部署" }}
        </button>
      </div>

      <h2 class="publish-h2">尚未發布的修改</h2>
      <p v-if="!modules.length" class="muted">沒有尚未發布的修改，草稿和網站上的內容相同。</p>
      <div v-for="mod in modules" :key="mod.module" class="diff-module">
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
              <p v-if="change.kind !== 'added'" class="diff-old"><span class="sr-only">原本：</span>{{ change.old }}</p>
              <p v-if="change.kind !== 'removed'" class="diff-new"><span class="sr-only">改為：</span>{{ change.new }}</p>
            </div>
          </li>
        </ul>
      </div>

      <div class="publish-form">
        <label class="form-label" for="publish-summary">變更摘要（選填）</label>
        <input id="publish-summary" v-model="summary" type="text" maxlength="200" placeholder="例如：更新服務價格、新增 FAQ" />
        <p class="hint">會顯示在版本紀錄，方便之後找到這一版。{{ summary.length }}/200</p>

        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <ul v-if="issues.length" class="issue-list">
          <li v-for="(issue, index) in issues" :key="index">{{ issue.module ? `${issue.module}：` : "" }}{{ issue.message }}</li>
        </ul>
        <p v-if="notice" class="notice" role="status">{{ notice }}</p>

        <div>
          <button type="button" class="btn" :disabled="!canPublish" @click="publish">
            {{ publishing ? "發布中…" : inProgress ? "部署中，請稍候" : `發布${changeCount ? `（${changeCount} 處修改）` : ""}` }}
          </button>
        </div>
        <p v-if="inProgress" class="hint">上一次發布還在部署中，完成後才能再次發布。</p>
      </div>
    </template>
  </section>
</template>

<style>
.deploy-card { display: grid; gap: 6px; margin: 16px 0; padding: 14px 16px; border: 1px solid var(--a-line); border-radius: 4px; background: var(--a-soft); }
.deploy-card p { margin: 0; }
.deploy-card .btn { justify-self: start; margin-top: 6px; }
.deploy-status.success { color: var(--a-sage-dark); }
.deploy-status.failure, .deploy-status.hook-failed { color: var(--a-danger); }
.deploy-status.in-progress { color: var(--a-gold-dark); }
.publish-h2 { margin: 24px 0 8px; color: var(--a-gold-dark); font-size: 18px; font-weight: 500; }
.diff-module h3 { margin: 16px 0 6px; font-size: 16px; font-weight: 500; }
.diff-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.diff-list li { padding: 10px 12px; border: 1px solid var(--a-line); border-radius: 4px; }
.diff-label { margin: 0 0 6px; font-size: 14px; color: var(--a-muted); word-break: break-word; }
.diff-values { display: grid; gap: 4px; }
.diff-values p { margin: 0; padding: 4px 8px; border-radius: 3px; white-space: pre-wrap; word-break: break-word; font-size: 14px; }
.diff-old { background: #fbf1ee; color: var(--a-danger); text-decoration: line-through; }
.diff-new { background: #f1f4ee; color: var(--a-sage-dark); }
.publish-form { display: grid; gap: 8px; margin-top: 24px; }
.publish-form input { min-height: 44px; padding: 8px 10px; border: 1px solid var(--a-line); border-radius: 3px; font: inherit; }
.form-label { font-size: 14px; }
.issue-list { margin: 0; padding-left: 20px; color: var(--a-danger); font-size: 14px; }
</style>
