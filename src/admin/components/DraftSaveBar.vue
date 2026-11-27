<script setup>
// Sticky save bar for draft editors: status, save button, error / conflict message.
import { computed } from "vue";

const props = defineProps({
  dirty: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  invalid: { type: Boolean, default: false },
  error: { type: String, default: "" },
  notice: { type: String, default: "" },
  conflict: { type: Boolean, default: false },
  updatedAt: { type: Number, default: 0 },
  updatedBy: { type: Object, default: null },
  canDiscard: { type: Boolean, default: false },
});
const emit = defineEmits(["save", "reload", "discard"]);

const formatTime = (ms) =>
  new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);

const status = computed(() => {
  if (props.saving) return "儲存中…";
  if (props.dirty) return "有尚未儲存的修改";
  if (!props.updatedAt) return "";
  const who = props.updatedBy?.name ? `，${props.updatedBy.name}` : "";
  return `草稿最後儲存：${formatTime(props.updatedAt)}${who}`;
});
</script>

<template>
  <div class="save-bar" :class="{ dirty: props.dirty }">
    <div class="save-bar-messages">
      <p v-if="props.error" class="alert" role="alert">
        {{ props.error }}
        <button v-if="props.conflict" type="button" class="link-button" @click="emit('reload')">重新載入最新內容</button>
      </p>
      <p v-else-if="props.invalid" class="alert" role="status">有欄位需要修正，修正後才能儲存。</p>
      <p v-else-if="props.notice && !props.dirty" class="notice" role="status">{{ props.notice }}（尚未發布，前台不受影響）</p>
      <p class="save-status">{{ status }}</p>
    </div>
    <button v-if="props.canDiscard" type="button" class="btn secondary" :disabled="props.saving" @click="emit('discard')">放棄草稿</button>
    <button type="button" class="btn" :disabled="props.saving || !props.dirty || props.invalid" @click="emit('save')">
      {{ props.saving ? "儲存中…" : "儲存草稿" }}
    </button>
  </div>
</template>

<style>
.save-bar {
  position: sticky;
  bottom: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 24px -28px -28px;
  padding: 12px 28px;
  border-top: 1px solid var(--a-line);
  background: rgba(255, 255, 255, 0.96);
}
.save-bar.dirty { box-shadow: 0 -4px 12px rgba(48, 43, 37, 0.08); }
.save-bar-messages { display: grid; flex: 1; gap: 6px; min-width: 0; }
.save-status { margin: 0; color: var(--a-muted); font-size: 13px; }
.save-bar.dirty .save-status { color: var(--a-gold-dark); }
.save-bar .btn { flex: none; }
.save-bar .btn:disabled { cursor: default; }
@media (max-width: 800px) {
  .save-bar { margin: 20px -20px -20px; padding: 10px 20px; }
}
</style>
