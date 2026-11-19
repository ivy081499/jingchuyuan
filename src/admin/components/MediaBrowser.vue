<script setup>
// Media library grid with search, paging, upload and (manage mode) trash bin + detail dialog.
// mode "manage": the M12 screen. mode "pick": inside the image picker; clicking an image selects it.
import { computed, onMounted, ref, watch } from "vue";
import { formatBytes, formatDate, listMedia, previewUrl } from "../media.js";
import AdminModal from "./AdminModal.vue";
import MediaDetail from "./MediaDetail.vue";
import MediaUploader from "./MediaUploader.vue";

const props = defineProps({
  mode: { type: String, default: "manage" },
  canEdit: { type: Boolean, default: false },
  current: { type: String, default: "" }, // currently chosen URL (pick mode)
});
const emit = defineEmits(["select", "unauthorized"]);

const tab = ref("active"); // "active" | "trash"
const q = ref("");
const page = ref(1);
const items = ref([]);
const total = ref(0);
const pageSize = ref(24);
const loading = ref(false);
const error = ref("");
const notice = ref("");
const selected = ref(null);
const showUploader = ref(props.mode === "manage");

const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
const picking = computed(() => props.mode === "pick");

let requestNo = 0;
async function load() {
  const no = ++requestNo;
  loading.value = true;
  error.value = "";
  const result = await listMedia({ q: q.value, page: page.value, trashed: tab.value === "trash" });
  if (no !== requestNo) return;
  loading.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message || "無法載入媒體庫";
    return;
  }
  items.value = result.data.items;
  total.value = result.data.total;
  pageSize.value = result.data.pageSize;
}
onMounted(load);

let searchTimer;
watch(q, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page.value = 1;
    load();
  }, 300);
});
watch(tab, () => {
  page.value = 1;
  selected.value = null;
  notice.value = "";
  load();
});
watch(page, load);

function onUploaded(item) {
  notice.value = `已上傳「${item.filename}」`;
  if (picking.value) {
    emit("select", item);
    return;
  }
  if (tab.value === "active" && page.value === 1 && !q.value) {
    items.value = [item, ...items.value].slice(0, pageSize.value);
    total.value += 1;
  } else {
    q.value = "";
    tab.value = "active";
    page.value = 1;
    load();
  }
}

function onChanged(item) {
  const movedOut = (tab.value === "trash") !== Boolean(item.trashedAt);
  if (movedOut) {
    items.value = items.value.filter((i) => i.id !== item.id);
    total.value -= 1;
    notice.value = item.trashedAt ? `「${item.filename}」已移到回收區，30 天後永久刪除` : `「${item.filename}」已還原`;
    selected.value = null;
  } else {
    items.value = items.value.map((i) => (i.id === item.id ? item : i));
    selected.value = item;
  }
}

function open(item) {
  if (picking.value) emit("select", item);
  else selected.value = item;
}
</script>

<template>
  <div class="media-browser">
    <div class="media-toolbar">
      <div v-if="!picking" class="media-tabs" role="tablist">
        <button type="button" role="tab" :aria-selected="tab === 'active'" :class="{ on: tab === 'active' }" @click="tab = 'active'">圖庫</button>
        <button type="button" role="tab" :aria-selected="tab === 'trash'" :class="{ on: tab === 'trash' }" @click="tab = 'trash'">回收區</button>
      </div>
      <input v-model="q" class="media-search" type="search" placeholder="搜尋檔名或說明文字" aria-label="搜尋圖片" />
      <button v-if="picking && props.canEdit" type="button" class="btn secondary" @click="showUploader = !showUploader">
        {{ showUploader ? "收起上傳" : "＋ 上傳新圖片" }}
      </button>
    </div>

    <MediaUploader v-if="props.canEdit && showUploader && tab === 'active'" @uploaded="onUploaded" @unauthorized="emit('unauthorized')" />

    <p v-if="tab === 'trash'" class="hint">回收區的圖片在網站上已無法顯示，移入 30 天後會永久刪除；在那之前都可以還原。</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="error" class="alert" role="alert">
      {{ error }} <button type="button" class="link-button" @click="load">再試一次</button>
    </p>

    <p v-if="loading && !items.length" class="muted">載入中…</p>
    <p v-else-if="!items.length && !error" class="muted">
      {{ q ? "找不到符合的圖片。" : tab === "trash" ? "回收區是空的。" : "媒體庫還沒有圖片。" }}
    </p>
    <ul v-else class="media-grid" :aria-busy="loading">
      <li v-for="item in items" :key="item.id">
        <button type="button" class="media-card" :class="{ current: picking && item.url === props.current }" @click="open(item)">
          <span class="media-thumb"><img :src="previewUrl(item)" :alt="item.alt" loading="lazy" /></span>
          <span class="media-name">{{ item.filename }}</span>
          <span class="media-meta">{{ item.width }}×{{ item.height }} · {{ formatBytes(item.bytes) }}</span>
          <span class="media-meta">{{ item.uploadedBy?.name || "系統匯入" }} · {{ formatDate(tab === "trash" ? item.trashedAt : item.createdAt) }}</span>
        </button>
      </li>
    </ul>

    <nav v-if="pages > 1" class="media-pager" aria-label="分頁">
      <button type="button" class="btn secondary" :disabled="page <= 1" @click="page -= 1">上一頁</button>
      <span>第 {{ page }} / {{ pages }} 頁（共 {{ total }} 張）</span>
      <button type="button" class="btn secondary" :disabled="page >= pages" @click="page += 1">下一頁</button>
    </nav>

    <AdminModal v-if="selected" :title="selected.filename" @close="selected = null">
      <MediaDetail
        :key="selected.id + ':' + (selected.trashedAt || 0)"
        :item="selected"
        :can-edit="props.canEdit"
        @changed="onChanged"
        @close="selected = null"
        @unauthorized="emit('unauthorized')"
      />
    </AdminModal>
  </div>
</template>

<style>
.media-browser { display: grid; gap: 14px; }
.media-toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.media-tabs { display: flex; border: 1px solid var(--a-line); border-radius: 3px; overflow: hidden; }
.media-tabs button { min-height: 44px; padding: 8px 16px; border: 0; background: #fff; color: var(--a-text); font: inherit; cursor: pointer; }
.media-tabs button.on { background: var(--a-gold); color: #fff; }
.media-search { flex: 1 1 220px; min-height: 44px; padding: 8px 12px; border: 1px solid var(--a-line); border-radius: 3px; font: inherit; }
.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.media-card {
  display: grid;
  gap: 4px;
  width: 100%;
  padding: 8px;
  border: 1px solid var(--a-line);
  border-radius: 4px;
  background: #fff;
  color: var(--a-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.media-card:hover, .media-card:focus-visible { border-color: var(--a-gold); }
.media-card.current { border-color: var(--a-gold); box-shadow: 0 0 0 2px rgba(189, 146, 82, 0.35); }
.media-thumb { display: block; aspect-ratio: 4 / 3; overflow: hidden; background: var(--a-soft); }
.media-thumb img { width: 100%; height: 100%; object-fit: cover; }
.media-name { overflow: hidden; font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.media-meta { color: var(--a-muted); font-size: 12px; }
.media-pager { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: center; font-size: 14px; }
@media (max-width: 600px) {
  .media-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .media-card { padding: 6px; }
}
</style>
