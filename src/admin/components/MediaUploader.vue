<script setup>
// Upload one image: drag-drop or file picker → compress in the browser → alt (required) → upload.
import { onBeforeUnmount, ref, useId } from "vue";
import { ACCEPT, compressImage, formatBytes, uploadMedia } from "../media.js";
import CountedField from "./CountedField.vue";

const emit = defineEmits(["uploaded", "unauthorized"]);

const inputId = useId();
const dragging = ref(false);
const busy = ref(""); // "compress" | "upload" | ""
const error = ref("");
const pending = ref(null); // { blob, width, height, filename, originalBytes, previewUrl }
const alt = ref("");
const filename = ref("");
const fileInput = ref(null);

function reset() {
  if (pending.value) URL.revokeObjectURL(pending.value.previewUrl);
  pending.value = null;
  alt.value = "";
  filename.value = "";
  if (fileInput.value) fileInput.value.value = "";
}
onBeforeUnmount(reset);

async function take(files) {
  error.value = "";
  if (!files?.length) return;
  if (files.length > 1) error.value = "一次上傳一張，已先處理第一張。";
  const file = files[0];
  reset();
  busy.value = "compress";
  try {
    const result = await compressImage(file);
    pending.value = { ...result, originalBytes: file.size, previewUrl: URL.createObjectURL(result.blob) };
    filename.value = result.filename;
  } catch (e) {
    error.value = e instanceof Error ? e.message : "無法處理這張圖片";
  } finally {
    busy.value = "";
  }
}

function onDrop(event) {
  dragging.value = false;
  take(event.dataTransfer?.files);
}

async function upload() {
  error.value = "";
  if (!alt.value.trim()) {
    error.value = "請填寫圖片說明文字（替代文字）後再上傳。";
    return;
  }
  busy.value = "upload";
  const result = await uploadMedia(pending.value.blob, { alt: alt.value.trim(), filename: filename.value.trim() || pending.value.filename });
  busy.value = "";
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) {
    error.value = result.data.message || "上傳失敗，請稍後再試";
    return;
  }
  reset();
  emit("uploaded", result.data.item);
}
</script>

<template>
  <div class="media-uploader">
    <label
      v-if="!pending"
      :for="inputId"
      class="drop-zone"
      :class="{ dragging, busy: busy }"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <span v-if="busy === 'compress'">壓縮中，請稍候…</span>
      <template v-else>
        <strong>拖曳圖片到這裡，或點這裡選擇圖片</strong>
        <small>JPG、PNG、WebP、HEIC，原檔 15MB 以內；會自動縮到長邊 2400px 並轉成 WebP（不支援的瀏覽器改存 JPG）</small>
      </template>
    </label>
    <input :id="inputId" ref="fileInput" class="sr-only" type="file" :accept="ACCEPT" :disabled="Boolean(busy)" @change="take($event.target.files)" />

    <div v-if="pending" class="upload-pending">
      <img :src="pending.previewUrl" alt="" class="upload-preview" />
      <div class="upload-fields">
        <p class="hint">
          {{ pending.width }}×{{ pending.height }}px，{{ formatBytes(pending.originalBytes) }} → 壓縮後 {{ formatBytes(pending.blob.size) }}
        </p>
        <CountedField v-model="alt" label="圖片說明文字（替代文字）" :max="120" required hint="描述圖片內容，給看不到圖片的人與搜尋引擎" />
        <CountedField v-model="filename" label="檔名" :max="120" hint="只用來在媒體庫辨識與搜尋" />
        <div class="upload-actions">
          <button type="button" class="btn" :disabled="Boolean(busy) || !alt.trim()" @click="upload">{{ busy === "upload" ? "上傳中…" : "上傳" }}</button>
          <button type="button" class="btn secondary" :disabled="Boolean(busy)" @click="reset">取消</button>
        </div>
      </div>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
  </div>
</template>

<style>
.media-uploader { display: grid; gap: 10px; }
.drop-zone {
  display: grid;
  gap: 6px;
  place-items: center;
  min-height: 120px;
  padding: 20px 16px;
  border: 2px dashed var(--a-line);
  border-radius: 4px;
  background: #fff;
  color: var(--a-gold-dark);
  text-align: center;
  cursor: pointer;
}
.drop-zone small { color: var(--a-muted); font-size: 13px; }
.drop-zone.dragging, .drop-zone:hover { border-color: var(--a-gold); background: rgba(189, 146, 82, 0.06); }
.drop-zone.busy { cursor: wait; }
.media-uploader:focus-within .drop-zone { outline: 2px solid rgba(189, 146, 82, 0.35); }
.upload-pending { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 16px; padding: 14px; border: 1px solid var(--a-line); border-radius: 4px; background: #fff; }
.upload-preview { width: 100%; max-height: 220px; object-fit: contain; background: var(--a-soft); }
.upload-fields { display: grid; gap: 12px; min-width: 0; }
.upload-actions { display: flex; flex-wrap: wrap; gap: 10px; }
@media (max-width: 600px) {
  .upload-pending { grid-template-columns: 1fr; }
}
</style>
