<script setup>
// M08 自訂頁面 — edits the `custom_pages` draft module.
// List (草稿／上線／封存) → one page: name, slug, status, block editor, SEO (same fields as M13).
// Renaming a page that is live on the website (latest published version): the API adds "old → new" to the redirects when the draft is saved.
import { computed, onMounted, ref, watch } from "vue";
import { z } from "zod";
import { CUSTOM_PAGE_LIMITS, CUSTOM_SLUG_PATTERN, customPageSchema, RESERVED_SLUGS } from "../../lib/content/schema.js";
import { customPagePath } from "../../lib/content/custom-pages.js";
import { api } from "../api.js";
import ButtonField from "../components/ButtonField.vue";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import ImageField from "../components/ImageField.vue";
import SectionCard from "../components/SectionCard.vue";
import SeoFields from "../components/SeoFields.vue";
import SortableList from "../components/SortableList.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("custom_pages", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const STATUS_LABELS = { draft: "草稿", published: "上線", archived: "封存" };
const BLOCK_TYPES = {
  text: "標題＋內文",
  imageText: "圖文並排",
  cards: "卡片列表",
  list: "條列",
  qa: "問答",
  buttons: "按鈕列",
  image: "單張大圖",
};

// Site settings (preview) and redirects (slug clash hints) come from other drafts; the API re-checks everything.
const site = ref(null);
const redirectSources = ref([]);
// Custom pages as published on the website (/api/content), to tell whether a renamed page is live.
const livePages = ref([]);
async function loadLivePages() {
  try {
    const response = await fetch("/api/content", { headers: { Accept: "application/json" } });
    const body = await response.json();
    livePages.value = (body?.data?.customPages || []).filter((p) => p.status === "published");
  } catch {
    livePages.value = [];
  }
}
const livePage = (page) => livePages.value.find((p) => p.id === page.id);
async function loadContext() {
  loadLivePages();
  const [siteResult, seoResult] = await Promise.all([api("/drafts/site"), api("/drafts/seo")]);
  if (siteResult.status === 401 || seoResult.status === 401) return emit("unauthorized");
  if (siteResult.ok) site.value = siteResult.data.draft.data.site;
  if (seoResult.ok) redirectSources.value = seoResult.data.draft.data.redirects.map((r) => r.from.replace(/\/+$/, "").toLowerCase());
}
onMounted(loadContext);

// Last saved copy of the pages, to tell whether a live page is being renamed.
const savedPages = ref([]);
watch(draft.revision, () => (savedPages.value = data.value ? JSON.parse(JSON.stringify(data.value.customPages)) : []));
const savedPage = (page) => savedPages.value.find((p) => p.id === page.id);

function slugProblem(slug, ownId) {
  if (!slug) return "必填";
  if (slug.length > 60) return "最多 60 字";
  if (!CUSTOM_SLUG_PATTERN.test(slug)) return "只能用小寫英文、數字與 -（不能以 - 開頭或結尾，也不能連續兩個 -）";
  if (RESERVED_SLUGS.includes(slug)) return "這個網址已被網站使用或是保留字，請換一個";
  if (data.value.customPages.some((p) => p.id !== ownId && p.slug === slug)) return "已有其他自訂頁面使用這個網址（含已封存）";
  const saved = ownId && savedPage({ id: ownId });
  if (redirectSources.value.includes(`/${slug}`) && saved?.slug !== slug) {
    // An automatic redirect back to this page is replaced when renaming back; the API decides.
    return livePage({ id: ownId }) ? "" : "這個網址已設定為轉址來源，請換一個，或先到「SEO 與轉址」移除該轉址";
  }
  return "";
}

const moduleSchema = z.object({ customPages: z.array(customPageSchema) });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  const errors = result.success ? {} : issuesToErrors(result.error.issues);
  data.value.customPages.forEach((page, index) => {
    const problem = slugProblem(page.slug, page.id);
    if (problem) errors[`customPages.${index}.slug`] ??= problem;
  });
  return errors;
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);
const hasErrors = (prefix) => Object.keys(errors.value).some((path) => path === prefix || path.startsWith(`${prefix}.`));
// Server issues outside this screen's fields (e.g. a menu still pointing at a page being archived).
const otherErrors = computed(() =>
  Object.entries(draft.serverErrors.value)
    .filter(([path]) => !path.startsWith("customPages."))
    .map(([path, message]) => (path.startsWith("nav") || path.startsWith("footerNav") ? `${message}（請先到「選單」移除這個項目）` : message)),
);

// ---- list ----
const filter = ref("all");
const counts = computed(() => {
  const result = { all: 0, draft: 0, published: 0, archived: 0 };
  for (const page of data.value?.customPages || []) {
    result.all++;
    result[page.status]++;
  }
  return result;
});
const listed = computed(() =>
  (data.value?.customPages || []).map((page, index) => ({ page, index })).filter(({ page }) => filter.value === "all" || page.status === filter.value),
);

// ---- create ----
const newName = ref("");
const newSlug = ref("");
const createTried = ref(false);
const newNameError = computed(() => (createTried.value && !newName.value.trim() ? "必填" : ""));
const newSlugError = computed(() => (createTried.value || newSlug.value ? slugProblem(newSlug.value, null) : ""));
function createPage() {
  createTried.value = true;
  if (!newName.value.trim() || newName.value.length > 40 || slugProblem(newSlug.value, null)) return;
  const page = {
    id: `page-${Date.now().toString(36)}`,
    title: newName.value.trim(),
    slug: newSlug.value,
    status: "draft",
    blocks: [],
    seo: { title: newName.value.trim(), description: "", noindex: false },
  };
  data.value.customPages.push(page);
  newName.value = newSlug.value = "";
  createTried.value = false;
  selectedId.value = page.id;
}

// ---- editor ----
const selectedId = ref(null);
const selectedIndex = computed(() => (data.value ? data.value.customPages.findIndex((p) => p.id === selectedId.value) : -1));
const page = computed(() => (selectedIndex.value >= 0 ? data.value.customPages[selectedIndex.value] : null));
const base = computed(() => `customPages.${selectedIndex.value}`);
const err = (path) => errors.value[`${base.value}.${path}`] || "";
const errorFor = (prefix) => (field) => err(`${prefix}.${field}`);

const renameNotice = computed(() => {
  const saved = page.value && savedPage(page.value);
  const online = page.value && livePage(page.value);
  if (!saved || !online || page.value.status !== "published" || saved.slug === page.value.slug || online.slug === page.value.slug) return "";
  if (!CUSTOM_SLUG_PATTERN.test(page.value.slug)) return "";
  return `這一頁已在網站上。儲存後會自動新增轉址：${customPagePath(online.slug)} → ${customPagePath(page.value.slug)}，舊網址仍能連到這一頁。`;
});

const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const emptyImage = () => ({ src: "", alt: "", label: "" });
const NEW_BLOCK = {
  text: () => ({ heading: "", body: "" }),
  imageText: () => ({ heading: "", body: "", image: emptyImage(), imageSide: "right" }),
  cards: () => ({ heading: "", cards: [] }),
  list: () => ({ heading: "", items: [] }),
  qa: () => ({ heading: "", items: [] }),
  buttons: () => ({ buttons: [{ label: "", href: "/contact/" }] }),
  image: () => ({ image: emptyImage() }),
};
const newBlockType = ref("text");
function addBlock() {
  const type = newBlockType.value;
  page.value.blocks.push({ id: newId("block"), visible: true, type, ...NEW_BLOCK[type]() });
}
const blockTitle = (block) => `${BLOCK_TYPES[block.type]}${block.heading ? `：${block.heading}` : ""}`;
</script>

<template>
  <section class="panel editor custom-pages">
    <h1>自訂頁面</h1>
    <p class="muted">新增網站上的內容頁。只有「上線」的頁面會出現在網站與 sitemap；不用的頁面請「封存」。修改後按「儲存草稿」；要等「發布」後才會出現在網站上。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent>
      <!-- list -->
      <template v-if="!page">
        <div class="status-tabs" role="tablist" aria-label="依狀態篩選">
          <button
            v-for="key in ['all', 'draft', 'published', 'archived']"
            :key="key"
            type="button"
            role="tab"
            :aria-selected="filter === key"
            :class="{ active: filter === key }"
            @click="filter = key"
          >
            {{ key === "all" ? "全部" : STATUS_LABELS[key] }}（{{ counts[key] }}）
          </button>
        </div>
        <p v-if="listed.length === 0" class="sortable-empty">目前沒有{{ filter === "all" ? "" : STATUS_LABELS[filter] }}頁面</p>
        <ul v-else class="page-list">
          <li v-for="{ page: item, index } in listed" :key="item.id">
            <div>
              <p class="page-list-title">{{ item.title || "（未命名）" }}</p>
              <p class="hint">{{ customPagePath(item.slug) }}</p>
            </div>
            <span class="badge" :class="{ on: item.status === 'published' }">{{ STATUS_LABELS[item.status] }}</span>
            <span v-if="hasErrors(`customPages.${index}`)" class="badge danger">需修正</span>
            <button type="button" class="btn secondary small" @click="selectedId = item.id">編輯</button>
          </li>
        </ul>

        <fieldset>
          <legend>新增頁面</legend>
          <div class="field-pair">
            <CountedField v-model="newName" label="頁面名稱" :max="40" :error="newNameError" />
            <CountedField
              v-model="newSlug"
              label="網址代稱"
              :max="60"
              placeholder="例如 gift-card"
              :hint="`網址會是 ${customPagePath(newSlug || '…')}；只能用小寫英文、數字與 -`"
              :error="newSlugError"
            />
          </div>
          <p class="hint">新頁面先存成「草稿」，內容編好後再改成「上線」。</p>
          <div><button type="button" class="btn secondary" @click="createPage">＋ 建立頁面</button></div>
        </fieldset>
      </template>

      <!-- one page -->
      <template v-else>
        <div><button type="button" class="link-button" @click="selectedId = null">← 回到頁面列表</button></div>

        <fieldset>
          <legend>基本資料</legend>
          <div class="field-pair">
            <CountedField v-model="page.title" label="頁面名稱" :max="40" required hint="後台與選單使用的名稱" :error="err('title')" />
            <CountedField
              v-model="page.slug"
              label="網址代稱"
              :max="60"
              required
              :hint="`網址：${customPagePath(page.slug || '…')}`"
              :error="err('slug')"
            />
          </div>
          <p v-if="renameNotice" class="notice">{{ renameNotice }}</p>
          <div class="field">
            <span class="field-head">狀態</span>
            <div class="toggle-row">
              <label v-for="(label, key) in STATUS_LABELS" :key="key" class="toggle inline"><input v-model="page.status" type="radio" :value="key" />{{ label }}</label>
            </div>
            <p class="field-hint">草稿與封存的頁面不會出現在網站上，也不能放進選單。</p>
          </div>
        </fieldset>

        <fieldset>
          <legend>內容區塊（{{ page.blocks.length }} / 最多 {{ CUSTOM_PAGE_LIMITS.blocks }}）</legend>
          <SortableList v-model="page.blocks" remove-confirm="確定要刪除這個區塊嗎？" empty-text="還沒有區塊，請從下方新增">
            <template #default="{ item: block, index: b }">
              <SectionCard v-model:visible="block.visible" :title="blockTitle(block)" :has-errors="hasErrors(`${base}.blocks.${b}`)">
                <CountedField v-if="'heading' in block" v-model="block.heading" label="標題" :max="80" :error="err(`blocks.${b}.heading`)" />

                <CountedField
                  v-if="block.type === 'text' || block.type === 'imageText'"
                  v-model="block.body"
                  label="內文"
                  :max="3000"
                  multiline
                  :rows="6"
                  hint="換行會保留"
                  :error="err(`blocks.${b}.body`)"
                />

                <template v-if="block.type === 'imageText'">
                  <ImageField :model-value="block.image" legend="圖片" :error-for="errorFor(`blocks.${b}.image`)" />
                  <div class="toggle-row">
                    <label class="toggle inline"><input v-model="block.imageSide" type="radio" value="left" />圖片在左</label>
                    <label class="toggle inline"><input v-model="block.imageSide" type="radio" value="right" />圖片在右</label>
                  </div>
                </template>

                <ImageField v-if="block.type === 'image'" :model-value="block.image" legend="圖片" :error-for="errorFor(`blocks.${b}.image`)" />

                <div v-if="block.type === 'cards'" class="sub-group">
                  <p class="sub-group-label">卡片（{{ block.cards.length }} / 最多 {{ CUSTOM_PAGE_LIMITS.cards }}）</p>
                  <SortableList v-model="block.cards" remove-confirm="確定要移除這張卡片嗎？" empty-text="目前沒有卡片">
                    <template #default="{ item: card, index: c }">
                      <div class="card-fields">
                        <CountedField v-model="card.title" :label="`卡片 ${c + 1} 標題`" :max="40" required :error="err(`blocks.${b}.cards.${c}.title`)" />
                        <CountedField v-model="card.body" label="內文" :max="300" multiline :error="err(`blocks.${b}.cards.${c}.body`)" />
                      </div>
                    </template>
                  </SortableList>
                  <button
                    type="button"
                    class="btn secondary add-btn"
                    :disabled="block.cards.length >= CUSTOM_PAGE_LIMITS.cards"
                    @click="block.cards.push({ id: newId('card'), title: '', body: '' })"
                  >
                    ＋ 新增卡片
                  </button>
                </div>

                <div v-if="block.type === 'list'" class="sub-group">
                  <p class="sub-group-label">條列（{{ block.items.length }} / 最多 {{ CUSTOM_PAGE_LIMITS.items }}）</p>
                  <SortableList v-model="block.items" remove-confirm="確定要移除這個條列項目嗎？" empty-text="目前沒有條列項目">
                    <template #default="{ item, index: i }">
                      <CountedField
                        :model-value="item"
                        :label="`條列項目 ${i + 1}`"
                        :max="200"
                        required
                        :error="err(`blocks.${b}.items.${i}`)"
                        @update:model-value="block.items[i] = $event"
                      />
                    </template>
                  </SortableList>
                  <button type="button" class="btn secondary add-btn" :disabled="block.items.length >= CUSTOM_PAGE_LIMITS.items" @click="block.items.push('')">
                    ＋ 新增條列項目
                  </button>
                </div>

                <div v-if="block.type === 'qa'" class="sub-group">
                  <p class="sub-group-label">問答（{{ block.items.length }} / 最多 {{ CUSTOM_PAGE_LIMITS.qa }}）</p>
                  <SortableList v-model="block.items" remove-confirm="確定要移除這則問答嗎？" empty-text="目前沒有問答">
                    <template #default="{ item, index: i }">
                      <div class="card-fields">
                        <CountedField v-model="item.question" :label="`問題 ${i + 1}`" :max="60" required :error="err(`blocks.${b}.items.${i}.question`)" />
                        <CountedField v-model="item.answer" label="答案" :max="500" required multiline :error="err(`blocks.${b}.items.${i}.answer`)" />
                      </div>
                    </template>
                  </SortableList>
                  <button
                    type="button"
                    class="btn secondary add-btn"
                    :disabled="block.items.length >= CUSTOM_PAGE_LIMITS.qa"
                    @click="block.items.push({ id: newId('qa'), question: '', answer: '' })"
                  >
                    ＋ 新增問答
                  </button>
                </div>

                <div v-if="block.type === 'buttons'" class="sub-group">
                  <p class="sub-group-label">按鈕（{{ block.buttons.length }} / 最多 {{ CUSTOM_PAGE_LIMITS.buttons }}）</p>
                  <p class="hint">第一個按鈕為主要樣式，其餘為次要樣式。</p>
                  <SortableList v-model="block.buttons" item-key="__none" remove-confirm="確定要移除這個按鈕嗎？" empty-text="目前沒有按鈕">
                    <template #default="{ item, index: i }">
                      <ButtonField :model-value="item" :legend="`按鈕 ${i + 1}`" :error-for="errorFor(`blocks.${b}.buttons.${i}`)" />
                    </template>
                  </SortableList>
                  <button
                    type="button"
                    class="btn secondary add-btn"
                    :disabled="block.buttons.length >= CUSTOM_PAGE_LIMITS.buttons"
                    @click="block.buttons.push({ label: '', href: '/contact/' })"
                  >
                    ＋ 新增按鈕
                  </button>
                </div>
              </SectionCard>
            </template>
          </SortableList>
          <div class="add-block">
            <div class="field">
              <label for="new-block-type">區塊類型</label>
              <select id="new-block-type" v-model="newBlockType">
                <option v-for="(label, key) in BLOCK_TYPES" :key="key" :value="key">{{ label }}</option>
              </select>
            </div>
            <button type="button" class="btn secondary" :disabled="page.blocks.length >= CUSTOM_PAGE_LIMITS.blocks" @click="addBlock">＋ 新增區塊</button>
          </div>
        </fieldset>

        <fieldset>
          <legend>SEO（搜尋與分享）</legend>
          <SeoFields :entry="page.seo" :error-for="errorFor('seo')" :site="site" :path="customPagePath(page.slug)" />
        </fieldset>
      </template>

      <ul v-if="otherErrors.length" class="alert other-errors" role="alert">
        <li v-for="message in otherErrors" :key="message">{{ message }}</li>
      </ul>

      <DraftSaveBar
        :dirty="draft.dirty.value"
        :saving="draft.saving.value"
        :invalid="invalid"
        :error="draft.error.value"
        :notice="draft.notice.value"
        :conflict="draft.conflict.value"
        :updated-at="draft.updatedAt.value"
        :updated-by="draft.updatedBy.value"
        @save="draft.save().then((saved) => saved && loadContext())"
        @reload="draft.reload()"
      />
    </form>
  </section>
</template>

<style>
.status-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.status-tabs button {
  min-height: 40px;
  padding: 6px 14px;
  border: 1px solid var(--a-line);
  border-radius: 999px;
  background: #fff;
  color: var(--a-text);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}
.status-tabs button.active { border-color: var(--a-gold); background: var(--a-soft); color: var(--a-gold-dark); }
.page-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.page-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--a-line); border-radius: 4px; background: #fff; }
.page-list li > div { flex: 1 1 200px; min-width: 0; }
.page-list-title { margin: 0; color: var(--a-text); }
.custom-pages .card-fields { display: grid; gap: 10px; }
.custom-pages .add-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.add-block { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.add-block .field { flex: 0 1 240px; }
.other-errors { padding-left: 28px; }
</style>
