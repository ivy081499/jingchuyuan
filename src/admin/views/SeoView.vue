<script setup>
// M13 SEO 與轉址 — edits the `seo` draft module (per-page SEO + redirects).
// Per-page fields and the search preview live in SeoFields (shared with custom pages, M08).
import { computed, onMounted, ref } from "vue";
import { z } from "zod";
import { FIXED_PAGE_KEYS, FIXED_PAGES, REDIRECTS_MAX, redirectListIssues, redirectSchema, seoEntrySchema } from "../../lib/content/schema.js";
import { api } from "../api.js";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import SeoFields from "../components/SeoFields.vue";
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

function addRedirect() {
  data.value.redirects.push({ id: `redirect-${Date.now().toString(36)}`, from: "", to: "" });
}
</script>

<template>
  <section class="panel editor">
    <h1>SEO 與轉址</h1>
    <p class="muted">設定固定頁面在搜尋結果與分享時顯示的內容，以及舊網址轉到新網址（自訂頁面的 SEO 在「自訂頁面」各頁設定）。修改後按「儲存草稿」；要等「發布」後才會生效。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent="draft.save()">
      <fieldset v-for="key in FIXED_PAGE_KEYS" :key="key">
        <legend>{{ PAGE_LABELS[key] }}（{{ FIXED_PAGES[key] }}）</legend>
        <SeoFields
          :entry="data.seo[key]"
          :error-for="(field) => err(`seo.${key}.${field}`)"
          :site="site"
          :path="FIXED_PAGES[key]"
          :title-hint="key === 'home' ? '首頁建議留空，只顯示品牌名稱。' : undefined"
        />
      </fieldset>

      <fieldset>
        <legend>轉址</legend>
        <p class="hint">舊網址會永久轉到新網址（301）。來源以 / 開頭；目的地可填站內路徑或 https 網址。後台、API 與媒體檔案（/media）的網址不能轉址；自訂頁面正在使用的網址也不能當作來源。上線中的自訂頁面改網址時，會自動在這裡新增轉址。</p>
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
        :can-discard="draft.canDiscard.value"
        @discard="draft.discard()"
      />
    </form>
  </section>
</template>

<style>
.redirect-pair { grid-template-columns: 1fr 1fr; }
@media (max-width: 600px) {
  .redirect-pair { grid-template-columns: 1fr; }
}
</style>
