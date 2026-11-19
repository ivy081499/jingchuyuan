<script setup>
// One library item: large preview, info, where it is used, edit alt / filename, trash / restore.
import { computed, onMounted, ref } from "vue";
import { api } from "../api.js";
import { formatBytes, formatDate, previewUrl } from "../media.js";
import CountedField from "./CountedField.vue";

const props = defineProps({
  item: { type: Object, required: true },
  canEdit: { type: Boolean, default: false },
});
const emit = defineEmits(["changed", "close", "unauthorized"]);

const alt = ref(props.item.alt);
const filename = ref(props.item.filename);
const references = ref(null); // null = loading
const inUse = ref([]); // locations from a refused trash
const busy = ref(false);
const error = ref("");
const notice = ref("");
const trashed = computed(() => Boolean(props.item.trashedAt));
const dirty = computed(() => alt.value.trim() !== props.item.alt || filename.value.trim() !== props.item.filename);

onMounted(async () => {
  const result = await api(`/media/${props.item.id}`);
  if (result.status === 401) return emit("unauthorized");
  references.value = result.ok ? result.data.references : [];
});

async function run(path, options, onOk) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  inUse.value = [];
  const result = await api(path, options);
  busy.value = false;
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message || "操作失敗，請稍後再試";
    if (result.data.code === "in-use") inUse.value = result.data.references || [];
    return;
  }
  notice.value = result.data.message || "";
  onOk?.(result.data.item);
  emit("changed", result.data.item);
}

const save = () =>
  run(`/media/${props.item.id}`, { method: "PATCH", body: { alt: alt.value, filename: filename.value } }, (item) => {
    alt.value = item.alt;
    filename.value = item.filename;
  });
function trash() {
  if (!window.confirm(`確定要把「${props.item.filename}」移到回收區嗎？30 天內可以還原。`)) return;
  run(`/media/${props.item.id}`, { method: "DELETE" });
}
const restore = () => run(`/media/${props.item.id}/restore`, { method: "POST" });
</script>

<template>
  <div class="media-detail">
    <img :src="previewUrl(props.item)" :alt="props.item.alt" class="media-detail-img" />
    <dl class="media-info">
      <dt>尺寸</dt><dd>{{ props.item.width }}×{{ props.item.height }}px</dd>
      <dt>大小</dt><dd>{{ formatBytes(props.item.bytes) }}</dd>
      <dt>上傳者</dt><dd>{{ props.item.uploadedBy?.name || "系統匯入" }}</dd>
      <dt>上傳時間</dt><dd>{{ formatDate(props.item.createdAt) }}</dd>
      <template v-if="trashed">
        <dt>移入回收區</dt><dd>{{ formatDate(props.item.trashedAt) }}（{{ formatDate(props.item.purgeAfter) }} 後永久刪除）</dd>
      </template>
      <template v-else>
        <dt>網址</dt><dd class="break">{{ props.item.url }}</dd>
      </template>
    </dl>

    <div v-if="!trashed" class="media-refs">
      <p class="sub-group-label">使用位置</p>
      <p v-if="references === null" class="hint">查詢中…</p>
      <p v-else-if="!references.length" class="hint">目前沒有任何頁面使用這張圖片。</p>
      <ul v-else>
        <li v-for="r in references" :key="r.location">{{ r.location }}</li>
      </ul>
    </div>

    <template v-if="props.canEdit && !trashed">
      <CountedField v-model="alt" label="圖片說明文字（替代文字）" :max="120" required hint="選圖時會帶入這段文字，各頁面仍可個別修改" />
      <CountedField v-model="filename" label="檔名" :max="120" required />
    </template>
    <template v-else-if="!trashed">
      <p><strong>說明文字：</strong>{{ props.item.alt }}</p>
    </template>

    <p v-if="error" class="alert" role="alert">
      {{ error }}
      <template v-if="inUse.length">
        <br />
        <span v-for="r in inUse" :key="r.location" class="in-use-line">・{{ r.location }}</span>
      </template>
    </p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>

    <div v-if="props.canEdit" class="detail-actions">
      <template v-if="!trashed">
        <button type="button" class="btn" :disabled="busy || !dirty || !alt.trim() || !filename.trim()" @click="save">儲存</button>
        <button type="button" class="btn secondary danger" :disabled="busy" @click="trash">移到回收區</button>
      </template>
      <button v-else type="button" class="btn" :disabled="busy" @click="restore">還原</button>
      <button type="button" class="btn secondary" @click="emit('close')">關閉</button>
    </div>
  </div>
</template>

<style>
.media-detail { display: grid; gap: 14px; }
.media-detail-img { width: 100%; max-height: 50vh; object-fit: contain; background: var(--a-soft); }
.media-info { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 14px; margin: 0; font-size: 14px; }
.media-info dt { color: var(--a-muted); }
.media-info dd { margin: 0; }
.break { word-break: break-all; }
.media-refs ul { margin: 6px 0 0; padding-left: 20px; font-size: 14px; }
.in-use-line { display: block; }
.detail-actions { display: flex; flex-wrap: wrap; gap: 10px; }
.btn.danger { border-color: var(--a-danger); color: var(--a-danger); }
.btn.danger:hover { background: #fbf1ee; }
</style>
