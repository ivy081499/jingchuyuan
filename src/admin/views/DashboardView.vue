<script setup>
// M04 儀表板 — unhandled inquiries, unpublished changes, last publish, quick links. Each card only shows
// what the signed-in role may use (the API leaves the other sections out).
import { computed, onMounted, ref } from "vue";
import { api } from "../api.js";
import { findModule } from "../modules.js";
import { deployFailed, deployStatusLabel, formatDateTime } from "../publish.js";

const props = defineProps({ me: { type: Object, required: true } });
const emit = defineEmits(["unauthorized"]);

const loading = ref(true);
const error = ref("");
const data = ref({});

async function load() {
  loading.value = true;
  error.value = "";
  const result = await api("/dashboard");
  loading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) error.value = result.data.message;
  else data.value = result.data;
}
onMounted(load);

// Draft module key → admin screen key ("custom_pages" → "custom-pages", form text lives in 表單設定).
const screenFor = (key) => (key === "contact_form" ? "form-settings" : key.replaceAll("_", "-"));
// Only link to screens the role can open (表單文字 is edited by super admins only).
const canOpen = (key) => {
  const screen = findModule(screenFor(key));
  return Boolean(screen && props.me.permissions.includes(screen.permission));
};

const quickLinks = computed(() =>
  ["services", "faqs", "inquiries", "publish"]
    .map(findModule)
    .filter((item) => item && props.me.permissions.includes(item.permission)),
);
</script>

<template>
  <section class="dashboard">
    <h1>儀表板</h1>
    <p class="muted">歡迎回來，{{ props.me.user.name || props.me.user.email }}。</p>

    <p v-if="loading" class="muted">載入中…</p>
    <p v-else-if="error" class="alert" role="alert">{{ error }} <button type="button" class="link-button" @click="load">重試</button></p>
    <div v-else class="dash-grid">
      <article v-if="data.inquiries" class="dash-card">
        <h2>未處理詢問</h2>
        <p class="dash-number">{{ data.inquiries.unhandled }}</p>
        <p v-if="!data.inquiries.recent.length" class="muted">目前沒有未處理的詢問。</p>
        <ul v-else class="dash-list">
          <li v-for="item in data.inquiries.recent" :key="item.id">
            <span>{{ item.name }}<template v-if="item.service">・{{ item.service }}</template></span>
            <span class="muted">{{ formatDateTime(item.createdAt) }}</span>
          </li>
        </ul>
        <a href="#/m/inquiries">查看詢問紀錄</a>
      </article>

      <article v-if="data.publish" class="dash-card">
        <h2>尚未發布的修改</h2>
        <p v-if="deployFailed(data.publish.latest)" class="alert" role="alert">
          第 {{ data.publish.latest.id }} 版部署失敗，網站尚未更新。<a href="#/m/publish">前往發布頁重新部署</a>
        </p>
        <p v-if="!data.publish.unpublished.length && !deployFailed(data.publish.latest)" class="muted">所有修改都已發布，網站是最新的。</p>
        <p v-else-if="!data.publish.unpublished.length" class="muted">所有修改都已發布。</p>
        <template v-else>
          <p>有 {{ data.publish.unpublished.length }} 個模組改過但還沒發布：</p>
          <ul class="dash-list">
            <li v-for="mod in data.publish.unpublished" :key="mod.key">
              <a v-if="canOpen(mod.key)" :href="`#/m/${screenFor(mod.key)}`">{{ mod.label }}</a>
              <span v-else>{{ mod.label }}<span class="muted">（由超級管理員修改）</span></span>
            </li>
          </ul>
          <a class="btn" href="#/m/publish">前往發布</a>
        </template>
      </article>

      <article v-if="data.publish" class="dash-card">
        <h2>最近一次發布</h2>
        <p v-if="!data.publish.latest" class="muted">還沒有發布過，網站目前顯示初始內容。</p>
        <dl v-else class="dash-facts">
          <dt>時間</dt>
          <dd>{{ formatDateTime(data.publish.latest.publishedAt) }}</dd>
          <dt>操作者</dt>
          <dd>{{ data.publish.latest.publishedBy ? data.publish.latest.publishedBy.name : "—" }}</dd>
          <dt>部署狀態</dt>
          <dd>{{ deployStatusLabel(data.publish.latest.deployStatus) }}</dd>
        </dl>
        <a href="#/m/versions">查看版本紀錄</a>
      </article>

      <article v-if="quickLinks.length" class="dash-card">
        <h2>快捷入口</h2>
        <div class="dash-links">
          <a v-for="item in quickLinks" :key="item.key" class="btn secondary" :href="`#/m/${item.key}`">{{ item.label }}</a>
        </div>
      </article>
    </div>
  </section>
</template>

<style>
.dashboard { max-width: 960px; }
.dashboard h1 { margin: 0 0 4px; color: var(--a-gold-dark); font-size: 24px; font-weight: 500; }
.dash-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; margin-top: 16px; }
.dash-card { display: grid; align-content: start; gap: 10px; padding: 20px; border: 1px solid var(--a-line); border-radius: 4px; background: var(--a-surface); min-width: 0; }
.dash-card h2 { margin: 0; color: var(--a-gold-dark); font-size: 17px; font-weight: 500; }
.dash-card p { margin: 0; }
.dash-card .btn { justify-self: start; text-decoration: none; }
.dash-number { color: var(--a-gold-dark); font-size: 36px; line-height: 1; }
.dash-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.dash-list li { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; word-break: break-word; }
.dash-list .muted { font-size: 13px; }
.dash-facts { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; margin: 0; }
.dash-facts dt { color: var(--a-muted); font-size: 14px; }
.dash-facts dd { margin: 0; }
.dash-links { display: flex; flex-wrap: wrap; gap: 8px; }
.dash-links .btn { text-decoration: none; }
</style>
