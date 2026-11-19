<script setup>
// M13 SEO 與轉址 — edits the `seo` draft module (per-page SEO + redirects).
// Length hints are warnings only (title ≤ 30, description 70–160); hard limits come from the schema.
import { computed, onMounted, ref } from "vue";
import { z } from "zod";
import { FIXED_PAGE_KEYS, FIXED_PAGES, REDIRECTS_MAX, redirectListIssues, redirectSchema, seoEntrySchema } from "../../lib/content/schema.js";
import { api } from "../api.js";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import SortableList from "../components/SortableList.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("seo", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const PAGE_LABELS = { home: "首頁", service: "服務方案", about: "緣起", faq: "常見問題", contact: "聯絡" };

// Brand name, site URL and default description come from the site settings draft (for the preview).
const site = ref(null);
onMounted(async () => {
  const result = await api("/drafts/site");
  if (result.status === 401) return emit("unauthorized");
  if (result.ok) site.value = result.data.draft.data.site;
});

const moduleSchema = z.object({
  seo: z.object(Object.fromEntries(FIXED_PAGE_KEYS.map((key) => [key, seoEntrySchema]))),
  redirects: z.array(redirectSchema).max(REDIRECTS_MAX),
});
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  const errors = result.success ? {} : issuesToErrors(result.error.issues);
  for (const issue of redirectListIssues(data.value.redirects, site.value?.siteUrl)) errors[`redirects.${issue.index}.${issue.field}`] ??= issue.message;
  return errors;
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (path) => errors.value[path] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

const titleWarning = (title) => (title.length > 30 ? `標題超過 30 字（目前 ${title.length} 字），在搜尋結果中可能被截斷。` : "");
function descriptionWarning(description) {
  if (!description) return "留空會使用「全站設定」的預設描述。";
  if (description.length < 70) return `描述少於 70 字（目前 ${description.length} 字），建議寫得完整一些。`;
  if (description.length > 160) return `描述超過 160 字（目前 ${description.length} 字），搜尋結果可能只顯示前段。`;
  return "";
}

function preview(key) {
  const entry = data.value.seo[key];
  const brand = site.value?.brandName || "";
  const base = (site.value?.siteUrl || "").replace(/\/+$/, "");
  return {
    title: entry.title ? `${entry.title} | ${brand}` : brand,
    url: `${base}${FIXED_PAGES[key]}`,
    description: entry.description || site.value?.defaultSeo?.description || "",
  };
}

function setImage(entry, value) {
  if (value) entry.image = value;
  else delete entry.image;
}

function addRedirect() {
  data.value.redirects.push({ id: `redirect-${Date.now().toString(36)}`, from: "", to: "" });
}
</script>

<template>
  <section class="panel editor">
    <h1>SEO 與轉址</h1>
    <p class="muted">設定每頁在搜尋結果與分享時顯示的內容，以及舊網址轉到新網址。修改後按「儲存草稿」；要等「發布」後才會生效。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent="draft.save()">
      <fieldset v-for="key in FIXED_PAGE_KEYS" :key="key">
        <legend>{{ PAGE_LABELS[key] }}（{{ FIXED_PAGES[key] }}）</legend>
        <CountedField
          v-model="data.seo[key].title"
          label="頁面標題"
          :max="60"
          :hint="titleWarning(data.seo[key].title) || (key === 'home' ? '首頁建議留空，只顯示品牌名稱。' : '建議 30 字以內；網站名稱會自動加在後面。')"
          :error="err(`seo.${key}.title`)"
        />
        <CountedField
          v-model="data.seo[key].description"
          label="頁面描述"
          :max="300"
          multiline
          :hint="descriptionWarning(data.seo[key].description) || '建議 70–160 字。'"
          :error="err(`seo.${key}.description`)"
        />
        <CountedField
          :model-value="data.seo[key].image ?? ''"
          label="分享圖路徑（選填）"
          hint="留空會使用「全站設定」的預設分享圖，例如 /images/home/hero.webp"
          :error="err(`seo.${key}.image`) && '路徑需以 / 開頭，不能有空白'"
          @update:model-value="setImage(data.seo[key], $event)"
        />
        <label class="toggle inline"><input v-model="data.seo[key].noindex" type="checkbox" />不讓搜尋引擎收錄這一頁</label>
        <p v-if="data.seo[key].noindex" class="hint">這一頁不會出現在 sitemap，頁面也會告訴搜尋引擎不要收錄。</p>

        <div class="serp-preview" aria-label="Google 搜尋結果預覽">
          <p class="serp-label">Google 搜尋結果預覽（實際顯示由 Google 決定）</p>
          <p class="serp-url">{{ preview(key).url }}</p>
          <p class="serp-title">{{ preview(key).title }}</p>
          <p class="serp-desc">{{ preview(key).description.length > 160 ? `${preview(key).description.slice(0, 160)}…` : preview(key).description }}</p>
        </div>
      </fieldset>

      <fieldset>
        <legend>轉址</legend>
        <p class="hint">舊網址會永久轉到新網址（301）。來源以 / 開頭；目的地可填站內路徑或 https 網址。後台與 API 的網址不能轉址。</p>
        <SortableList v-model="data.redirects" remove-confirm="確定要移除這筆轉址嗎？" empty-text="目前沒有轉址">
          <template #default="{ item, index }">
            <div class="field-pair redirect-pair">
              <CountedField v-model="item.from" label="舊網址（來源）" required placeholder="/old-page/" :error="err(`redirects.${index}.from`)" />
              <CountedField v-model="item.to" label="新網址（目的地）" required placeholder="/service/ 或 https://…" :error="err(`redirects.${index}.to`)" />
            </div>
          </template>
        </SortableList>
        <button type="button" class="btn secondary add-btn" :disabled="data.redirects.length >= REDIRECTS_MAX" @click="addRedirect">＋ 新增轉址</button>
      </fieldset>

      <DraftSaveBar
        :dirty="draft.dirty.value"
        :saving="draft.saving.value"
        :invalid="invalid"
        :error="draft.error.value"
        :notice="draft.notice.value"
        :conflict="draft.conflict.value"
        :updated-at="draft.updatedAt.value"
        :updated-by="draft.updatedBy.value"
        @save="draft.save()"
        @reload="draft.reload()"
      />
    </form>
  </section>
</template>

<style>
.serp-preview { display: grid; gap: 2px; padding: 14px 16px; border: 1px solid var(--a-line); border-radius: 4px; background: #fff; font-family: Arial, sans-serif; }
.serp-preview p { margin: 0; }
.serp-label { margin-bottom: 6px !important; color: var(--a-muted); font-family: inherit; font-size: 12px; }
.serp-url { color: #202124; font-size: 13px; word-break: break-all; }
.serp-title { color: #1a0dab; font-size: 19px; line-height: 1.3; overflow-wrap: anywhere; }
.serp-desc { color: #4d5156; font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
.redirect-pair { grid-template-columns: 1fr 1fr; }
@media (max-width: 600px) {
  .redirect-pair { grid-template-columns: 1fr; }
}
</style>
