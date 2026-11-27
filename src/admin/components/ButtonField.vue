<script setup>
// Button editor: label + link. The link is a fixed site page or a live custom page from a picker,
// another site path, or an https URL (schema `buttonSchema`; links to draft / archived custom pages are refused).
import { computed, onMounted, ref, useId } from "vue";
import { customPagePath } from "../../lib/content/custom-pages.js";
import { FIXED_PAGES } from "../../lib/content/schema.js";
import { api } from "../api.js";
import CountedField from "./CountedField.vue";

// Live custom pages (draft status 上線), shared by every button field; reloaded when older than 30 s.
const livePages = ref([]);
let loadedAt = 0;
let loading = null;
function loadLivePages() {
  if (loading || Date.now() - loadedAt < 30000) return;
  loading = api("/drafts/custom_pages")
    .then((result) => {
      if (result.ok) livePages.value = result.data.draft.data.customPages.filter((p) => p.status === "published");
      loadedAt = Date.now();
    })
    .finally(() => (loading = null));
}

const PAGE_LABELS = { home: "首頁", service: "服務方案", about: "緣起", faq: "常見問題", contact: "聯絡" };

const props = defineProps({
  modelValue: { type: Object, required: true }, // { label, href } — edited in place
  legend: { type: String, required: true },
  errorFor: { type: Function, required: true }, // field => message
});

const id = useId();
onMounted(loadLivePages);
const pagePaths = computed(() => [...Object.values(FIXED_PAGES), ...livePages.value.map((p) => customPagePath(p.slug))]);
// Set when "other path" / "URL" is picked, so typing e.g. "/faq/" doesn't flip the picker.
const manual = ref(null);
const mode = computed(() => {
  if (manual.value) return manual.value;
  const href = props.modelValue.href;
  if (pagePaths.value.includes(href)) return href;
  if (href.startsWith("/") && !href.startsWith("//")) return "path";
  return "url";
});
function setMode(value) {
  manual.value = value === "url" || value === "path" ? value : null;
  if (value === "url") props.modelValue.href = "https://";
  else if (value === "path") props.modelValue.href = "/";
  else props.modelValue.href = value;
}
</script>

<template>
  <div class="sub-group">
    <p class="sub-group-label">{{ props.legend }}</p>
    <div class="field-pair">
      <CountedField v-model="props.modelValue.label" label="按鈕文字" :max="20" required :error="props.errorFor('label')" />
      <div class="field">
        <label :for="`${id}-mode`">連到</label>
        <select :id="`${id}-mode`" :value="mode" @change="setMode($event.target.value)">
          <optgroup label="站內頁面">
            <option v-for="(path, key) in FIXED_PAGES" :key="key" :value="path">{{ PAGE_LABELS[key] }}（{{ path }}）</option>
            <option v-for="page in livePages" :key="page.id" :value="customPagePath(page.slug)">{{ page.title }}（{{ customPagePath(page.slug) }}）</option>
            <option value="path">其他站內路徑…</option>
          </optgroup>
          <option value="url">外部網址（https）…</option>
        </select>
      </div>
    </div>
    <CountedField
      v-if="mode === 'path' || mode === 'url'"
      v-model="props.modelValue.href"
      :label="mode === 'url' ? '外部網址' : '站內路徑'"
      :type="mode === 'url' ? 'url' : 'text'"
      inputmode="url"
      required
      :hint="mode === 'url' ? '須以 https:// 開頭' : '以 / 開頭，例如 /faq/'"
      :error="props.errorFor('href') && (props.errorFor('href').includes('未上線') ? props.errorFor('href') : '連結需為 / 開頭的站內路徑或 https 網址')"
    />
  </div>
</template>
