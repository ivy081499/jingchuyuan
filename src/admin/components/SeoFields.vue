<script setup>
// Per-page SEO fields (spec M13): title, description, share image, noindex, Google preview.
// Used by the SEO screen (fixed pages) and the custom pages editor (M08).
// Length hints are warnings only (title ≤ 30, description 70–160); hard limits come from the schema.
import { computed } from "vue";
import CountedField from "./CountedField.vue";
import ImageSrcField from "./ImageSrcField.vue";

const props = defineProps({
  entry: { type: Object, required: true }, // { title, description, image?, noindex } — edited in place
  errorFor: { type: Function, required: true }, // field => message
  site: { type: Object, default: null }, // site settings draft (brand name, URL, default description)
  path: { type: String, required: true }, // page path for the preview URL
  titleHint: { type: String, default: "建議 30 字以內；網站名稱會自動加在後面。" },
});

const titleWarning = computed(() => {
  const { title } = props.entry;
  return title.length > 30 ? `標題超過 30 字（目前 ${title.length} 字），在搜尋結果中可能被截斷。` : "";
});
const descriptionWarning = computed(() => {
  const { description } = props.entry;
  if (!description) return "留空會使用「全站設定」的預設描述。";
  if (description.length < 70) return `描述少於 70 字（目前 ${description.length} 字），建議寫得完整一些。`;
  if (description.length > 160) return `描述超過 160 字（目前 ${description.length} 字），搜尋結果可能只顯示前段。`;
  return "";
});

const preview = computed(() => {
  const brand = props.site?.brandName || "";
  const base = (props.site?.siteUrl || "").replace(/\/+$/, "");
  const description = props.entry.description || props.site?.defaultSeo?.description || "";
  return {
    title: props.entry.title ? `${props.entry.title} | ${brand}` : brand,
    url: `${base}${props.path}`,
    description: description.length > 160 ? `${description.slice(0, 160)}…` : description,
  };
});

function setImage(value) {
  if (value) props.entry.image = value;
  else delete props.entry.image;
}
</script>

<template>
  <CountedField v-model="props.entry.title" label="頁面標題" :max="60" :hint="titleWarning || props.titleHint" :error="props.errorFor('title')" />
  <CountedField
    v-model="props.entry.description"
    label="頁面描述"
    :max="300"
    multiline
    :hint="descriptionWarning || '建議 70–160 字。'"
    :error="props.errorFor('description')"
  />
  <ImageSrcField
    :model-value="props.entry.image ?? ''"
    label="分享圖（選填）"
    clearable
    hint="分享到社群時顯示的圖片；不選會使用「全站設定」的預設分享圖。"
    :error="props.errorFor('image')"
    @update:model-value="setImage"
  />
  <label class="toggle inline"><input v-model="props.entry.noindex" type="checkbox" />不讓搜尋引擎收錄這一頁</label>
  <p v-if="props.entry.noindex" class="hint">這一頁不會出現在 sitemap，頁面也會告訴搜尋引擎不要收錄。</p>

  <div class="serp-preview" aria-label="Google 搜尋結果預覽">
    <p class="serp-label">Google 搜尋結果預覽（實際顯示由 Google 決定）</p>
    <p class="serp-url">{{ preview.url }}</p>
    <p class="serp-title">{{ preview.title }}</p>
    <p class="serp-desc">{{ preview.description }}</p>
  </div>
</template>

<style>
.serp-preview { display: grid; gap: 2px; padding: 14px 16px; border: 1px solid var(--a-line); border-radius: 4px; background: #fff; font-family: Arial, sans-serif; }
.serp-preview p { margin: 0; }
.serp-label { margin-bottom: 6px !important; color: var(--a-muted); font-family: inherit; font-size: 12px; }
.serp-url { color: #202124; font-size: 13px; word-break: break-all; }
.serp-title { color: #1a0dab; font-size: 19px; line-height: 1.3; overflow-wrap: anywhere; }
.serp-desc { color: #4d5156; font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
</style>
