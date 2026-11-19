<script setup>
// M12 媒體庫 — upload, search, edit alt, trash / restore. Support staff can only view.
import MediaBrowser from "../components/MediaBrowser.vue";

const props = defineProps({ canEdit: { type: Boolean, default: false } });
const emit = defineEmits(["unauthorized"]);
</script>

<template>
  <section class="panel media-panel">
    <h1>媒體庫</h1>
    <p class="muted">
      網站使用的圖片都放在這裡。上傳時會自動壓縮（WebP，部分手機瀏覽器為 JPG）；每張圖都要填說明文字。正在被頁面使用的圖片不能刪除。
      <template v-if="!props.canEdit">您的帳號只能檢視。</template>
    </p>
    <MediaBrowser mode="manage" :can-edit="props.canEdit" @unauthorized="emit('unauthorized')" />
  </section>
</template>

<style>
.panel.media-panel { max-width: 1100px; }
</style>
