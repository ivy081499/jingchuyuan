<script setup>
// Image chooser replacing typed image paths (spec M12 選圖): preview + "choose from library / upload".
// Value is a site path: a library item "/media/<key>" or a legacy "/images/..." file.
import { ref, useId } from "vue";
import { mediaKeyFromUrl } from "../../lib/content/media.js";
import AdminModal from "./AdminModal.vue";
import MediaBrowser from "./MediaBrowser.vue";

const props = defineProps({
  modelValue: { type: String, default: "" },
  label: { type: String, required: true },
  required: { type: Boolean, default: false },
  clearable: { type: Boolean, default: false },
  hint: { type: String, default: "" },
  error: { type: String, default: "" },
});
const emit = defineEmits(["update:modelValue", "picked"]);

const id = useId();
const open = ref(false);
const broken = ref(false);

function pick(item) {
  broken.value = false;
  emit("update:modelValue", item.url);
  emit("picked", item);
  open.value = false;
}
function clear() {
  broken.value = false;
  emit("update:modelValue", "");
}
</script>

<template>
  <div class="field image-src-field" :class="{ invalid: Boolean(props.error) || (props.required && !props.modelValue) }">
    <div class="field-head">
      <span :id="id" class="field-label">{{ props.label }}<span v-if="props.required" class="req" aria-hidden="true">＊</span></span>
    </div>
    <div class="image-src-body" role="group" :aria-labelledby="id">
      <span class="image-src-thumb">
        <img v-if="props.modelValue && !broken" :src="props.modelValue" alt="" @error="broken = true" />
        <span v-else-if="props.modelValue" class="image-src-missing">找不到圖片</span>
        <span v-else class="image-src-missing">尚未選圖</span>
      </span>
      <div class="image-src-side">
        <p v-if="props.modelValue" class="image-src-path">
          {{ props.modelValue }}
          <span v-if="!mediaKeyFromUrl(props.modelValue)" class="badge">原有圖片</span>
        </p>
        <div class="image-src-actions">
          <button type="button" class="btn secondary" @click="open = true">{{ props.modelValue ? "更換圖片" : "選擇圖片" }}</button>
          <button v-if="props.clearable && props.modelValue" type="button" class="btn secondary" @click="clear">移除圖片</button>
        </div>
      </div>
    </div>
    <p v-if="props.hint" class="field-hint">{{ props.hint }}</p>
    <p v-if="props.error || (props.required && !props.modelValue)" class="field-error" role="alert">{{ props.error || "請選擇圖片" }}</p>

    <Teleport to="body">
    <AdminModal v-if="open" :title="`選擇圖片：${props.label}`" wide @close="open = false">
      <p class="hint">點圖片即可選用，也可以當場上傳新圖片。</p>
      <MediaBrowser mode="pick" can-edit :current="props.modelValue" @select="pick" />
    </AdminModal>
    </Teleport>
  </div>
</template>

<style>
.image-src-body { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
.image-src-thumb { display: grid; flex: none; place-items: center; width: 140px; aspect-ratio: 4 / 3; overflow: hidden; border: 1px solid var(--a-line); border-radius: 3px; background: var(--a-soft); }
.image-src-thumb img { width: 100%; height: 100%; object-fit: cover; }
.image-src-missing { color: var(--a-muted); font-size: 13px; }
.image-src-side { display: grid; flex: 1 1 200px; gap: 8px; min-width: 0; }
.image-src-path { margin: 0; color: var(--a-muted); font-size: 13px; word-break: break-all; }
.image-src-actions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
