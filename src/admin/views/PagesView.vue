<script setup>
// M07 頁面內容 — edits the `pages` draft module.
// Left: page picker. Right: one collapsible card per section (fields per spec table).
import { computed, ref } from "vue";
import { z } from "zod";
import { NOT_FOUND_DEFAULT, PAGE_LIST_LIMITS, pagesSchema } from "../../lib/content/schema.js";
import ButtonField from "../components/ButtonField.vue";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import ImageField from "../components/ImageField.vue";
import SectionCard from "../components/SectionCard.vue";
import SortableList from "../components/SortableList.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("pages", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

// Field types: text | image | button | optButton | strings | cards | optUrl
const eyebrow = { key: "eyebrow", type: "text", label: "小標", max: 40, hint: "標題上方的英文小字" };
const title = { key: "title", type: "text", label: "標題", max: 80, required: true };
const lead = (max = 400) => ({ key: "lead", type: "text", label: "引言", max, multiline: true });
const image = { key: "image", type: "image", label: "圖片" };
const PAGES = [
  {
    key: "home",
    label: "首頁",
    path: "/",
    sections: [
      {
        key: "hero",
        label: "主視覺",
        fields: [
          { ...image, label: "主視覺圖片" },
          eyebrow,
          title,
          lead(),
          { key: "primaryButton", type: "button", label: "主按鈕" },
          { key: "secondaryButton", type: "optButton", label: "次按鈕" },
        ],
      },
      {
        key: "intro",
        label: "服務介紹",
        fields: [
          eyebrow,
          title,
          { key: "body", type: "text", label: "內文", max: 600, multiline: true, rows: 4 },
          { key: "items", type: "strings", label: "條列", itemLabel: "條列項目", max: 200, limit: PAGE_LIST_LIMITS.items },
          image,
        ],
      },
      {
        key: "audience",
        label: "適合哪些人",
        fields: [eyebrow, title, lead(), { key: "cards", type: "cards", label: "卡片", itemLabel: "卡片", limit: PAGE_LIST_LIMITS.cards }],
      },
      {
        key: "flow",
        label: "預約流程",
        fields: [eyebrow, title, { key: "steps", type: "cards", label: "步驟", itemLabel: "步驟", numbered: true, limit: PAGE_LIST_LIMITS.steps }],
      },
      {
        key: "feedback",
        label: "心得回饋",
        note: "回饋內容在「心得回饋」管理；沒有可顯示的回饋時，這個區塊不會出現。",
        fields: [eyebrow, title, image],
      },
    ],
  },
  {
    key: "service",
    label: "服務方案",
    path: "/service/",
    sections: [
      {
        key: "intro",
        label: "開頭",
        fields: [eyebrow, title, lead(), image, { key: "primaryButton", type: "button", label: "主按鈕" }, { key: "secondaryButton", type: "optButton", label: "次按鈕" }],
      },
      { key: "list", label: "服務列表", note: "服務內容在「服務項目」管理。", fields: [eyebrow, title] },
      {
        key: "booking",
        label: "付款與預約",
        fields: [eyebrow, title, { key: "items", type: "strings", label: "條列", itemLabel: "條列項目", max: 200, limit: PAGE_LIST_LIMITS.items }],
      },
    ],
  },
  {
    key: "about",
    label: "緣起",
    path: "/about/",
    sections: [
      {
        key: "body",
        label: "正文",
        fields: [
          eyebrow,
          title,
          { key: "paragraphs", type: "strings", label: "段落", itemLabel: "段落", max: 1000, multiline: true, limit: PAGE_LIST_LIMITS.paragraphs },
          image,
        ],
      },
    ],
  },
  {
    key: "faq",
    label: "常見問題",
    path: "/faq/",
    sections: [{ key: "intro", label: "開頭", note: "問答內容在「常見問題」管理。", fields: [title, lead()] }],
  },
  {
    key: "contact",
    label: "聯絡",
    path: "/contact/",
    sections: [
      {
        key: "intro",
        label: "開頭",
        fields: [
          eyebrow,
          title,
          lead(600),
          image,
          { key: "lineButtonLabel", type: "text", label: "LINE 按鈕文字", max: 20, required: true, hint: "連結自動使用「全站設定」的 LINE ID" },
          { key: "instagramButtonLabel", type: "text", label: "Instagram 按鈕文字", max: 20, required: true },
          { key: "instagramUrl", type: "optUrl", label: "Instagram 按鈕網址（選填）", hint: "留空則使用「全站設定」的 Instagram 帳號" },
        ],
      },
      {
        key: "form",
        label: "表單區",
        note: "表單欄位與選項在「表單設定」管理。",
        fields: [eyebrow, title, { key: "description", type: "text", label: "說明", max: 400, multiline: true }],
      },
    ],
  },
  // 404 has one fixed section (no "顯示" switch); see notFoundFields below.
  { key: "notFound", label: "404 頁", path: "/404", sections: [] },
];

// 404 text is optional in stored content (defaults apply); it is created on the first edit.
const NOT_FOUND_FIELDS = [
  { key: "title", label: "標題", max: 80, required: true },
  { key: "description", label: "說明", max: 400, multiline: true },
  { key: "backLabel", label: "返回按鈕文字", max: 20, required: true, hint: "按鈕固定連到首頁" },
];
const notFound = computed(() => data.value?.pages.notFound ?? NOT_FOUND_DEFAULT);
function setNotFound(key, value) {
  data.value.pages.notFound ??= { ...NOT_FOUND_DEFAULT };
  data.value.pages.notFound[key] = value;
}

const currentKey = ref("home");
const currentPage = computed(() => PAGES.find((page) => page.key === currentKey.value));

const moduleSchema = z.object({ pages: pagesSchema });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  return result.success ? {} : issuesToErrors(result.error.issues);
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);
const prefixHasErrors = (prefix) => Object.keys(errors.value).some((path) => path === prefix || path.startsWith(`${prefix}.`));
const sectionPath = (page, section) => `pages.${page}.${section}`;
const errorFor = (base) => (field) => errors.value[`${base}.${field}`] || "";

// Secondary buttons can be removed (null); remember the last value so re-enabling restores it.
const stashedButtons = new Map();
function toggleOptButton(sec, key, path, on) {
  if (on) sec[key] = stashedButtons.get(path) || { label: "", href: "/contact/" };
  else {
    stashedButtons.set(path, sec[key]);
    sec[key] = null;
  }
}
function setOptUrl(sec, key, value) {
  if (value) sec[key] = value;
  else delete sec[key];
}

const newId = (prefix) => `${prefix}-${Date.now().toString(36)}`;
const addString = (list) => list.push("");
const addCard = (list, prefix) => list.push({ id: newId(prefix), title: "", body: "" });
</script>

<template>
  <section class="panel editor pages-editor">
    <h1>頁面內容</h1>
    <p class="muted">先在左側選頁面，再展開要修改的區塊。修改後按「儲存草稿」；要等「發布」後才會出現在網站上。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="pages-layout" novalidate @submit.prevent="draft.save()">
      <nav class="page-picker" aria-label="選擇頁面">
        <button
          v-for="page in PAGES"
          :key="page.key"
          type="button"
          :class="{ active: currentKey === page.key }"
          :aria-current="currentKey === page.key ? 'page' : undefined"
          @click="currentKey = page.key"
        >
          {{ page.label }}
          <span v-if="prefixHasErrors(`pages.${page.key}`)" class="badge danger">需修正</span>
        </button>
      </nav>

      <div class="page-sections">
        <p v-if="currentKey !== 'notFound'" class="hint">
          網址：<a :href="currentPage.path" target="_blank" rel="noopener">{{ currentPage.path }}</a>（目前網站上的版本）
        </p>
        <section v-if="currentKey === 'notFound'" class="section-card">
          <div class="section-card-body">
            <p class="hint">網址打錯或頁面已不存在時顯示這一頁；搜尋引擎不會收錄。</p>
            <CountedField
              v-for="field in NOT_FOUND_FIELDS"
              :key="field.key"
              :model-value="notFound[field.key]"
              :label="field.label"
              :max="field.max"
              :required="field.required"
              :multiline="field.multiline"
              :hint="field.hint"
              :error="errors[`pages.notFound.${field.key}`] || ''"
              @update:model-value="setNotFound(field.key, $event)"
            />
          </div>
        </section>
        <SectionCard
          v-for="section in currentPage.sections"
          :key="`${currentPage.key}-${section.key}`"
          v-model:visible="data.pages[currentPage.key][section.key].visible"
          :title="section.label"
          :note="section.note"
          :has-errors="prefixHasErrors(sectionPath(currentPage.key, section.key))"
        >
          <template v-for="field in section.fields" :key="field.key">
            <CountedField
              v-if="field.type === 'text'"
              v-model="data.pages[currentPage.key][section.key][field.key]"
              :label="field.label"
              :max="field.max"
              :required="field.required"
              :multiline="field.multiline"
              :rows="field.rows || 3"
              :hint="field.hint"
              :error="errorFor(sectionPath(currentPage.key, section.key))(field.key)"
            />

            <ImageField
              v-else-if="field.type === 'image'"
              :model-value="data.pages[currentPage.key][section.key][field.key]"
              :legend="field.label"
              :error-for="errorFor(`${sectionPath(currentPage.key, section.key)}.${field.key}`)"
            />

            <ButtonField
              v-else-if="field.type === 'button'"
              :model-value="data.pages[currentPage.key][section.key][field.key]"
              :legend="field.label"
              :error-for="errorFor(`${sectionPath(currentPage.key, section.key)}.${field.key}`)"
            />

            <div v-else-if="field.type === 'optButton'" class="sub-group">
              <label class="toggle inline">
                <input
                  type="checkbox"
                  :checked="data.pages[currentPage.key][section.key][field.key] !== null"
                  @change="
                    toggleOptButton(
                      data.pages[currentPage.key][section.key],
                      field.key,
                      `${sectionPath(currentPage.key, section.key)}.${field.key}`,
                      $event.target.checked,
                    )
                  "
                />顯示{{ field.label }}
              </label>
              <ButtonField
                v-if="data.pages[currentPage.key][section.key][field.key]"
                :model-value="data.pages[currentPage.key][section.key][field.key]"
                :legend="field.label"
                :error-for="errorFor(`${sectionPath(currentPage.key, section.key)}.${field.key}`)"
              />
            </div>

            <CountedField
              v-else-if="field.type === 'optUrl'"
              :model-value="data.pages[currentPage.key][section.key][field.key] ?? ''"
              :label="field.label"
              type="url"
              inputmode="url"
              :hint="field.hint"
              :error="errorFor(sectionPath(currentPage.key, section.key))(field.key) && '網址須以 https:// 開頭'"
              @update:model-value="setOptUrl(data.pages[currentPage.key][section.key], field.key, $event)"
            />

            <div v-else-if="field.type === 'strings'" class="sub-group">
              <p class="sub-group-label">{{ field.label }}（{{ data.pages[currentPage.key][section.key][field.key].length }} / 最多 {{ field.limit }}）</p>
              <SortableList
                v-model="data.pages[currentPage.key][section.key][field.key]"
                :remove-confirm="`確定要移除這個${field.itemLabel}嗎？`"
                :empty-text="`目前沒有${field.itemLabel}`"
              >
                <template #default="{ item, index }">
                  <CountedField
                    :model-value="item"
                    :label="`${field.itemLabel} ${index + 1}`"
                    :max="field.max"
                    required
                    :multiline="field.multiline"
                    :rows="field.multiline ? 4 : 2"
                    :error="errorFor(sectionPath(currentPage.key, section.key))(`${field.key}.${index}`)"
                    @update:model-value="data.pages[currentPage.key][section.key][field.key][index] = $event"
                  />
                </template>
              </SortableList>
              <button
                type="button"
                class="btn secondary add-btn"
                :disabled="data.pages[currentPage.key][section.key][field.key].length >= field.limit"
                @click="addString(data.pages[currentPage.key][section.key][field.key])"
              >
                ＋ 新增{{ field.itemLabel }}
              </button>
            </div>

            <div v-else-if="field.type === 'cards'" class="sub-group">
              <p class="sub-group-label">{{ field.label }}（{{ data.pages[currentPage.key][section.key][field.key].length }} / 最多 {{ field.limit }}）</p>
              <p v-if="field.numbered" class="hint">編號依排列順序自動產生（01、02…）。</p>
              <SortableList
                v-model="data.pages[currentPage.key][section.key][field.key]"
                :remove-confirm="`確定要移除這個${field.itemLabel}嗎？`"
                :empty-text="`目前沒有${field.itemLabel}`"
              >
                <template #default="{ item, index }">
                  <div class="card-fields">
                    <CountedField
                      v-model="item.title"
                      :label="field.numbered ? `步驟 ${String(index + 1).padStart(2, '0')} 標題` : `${field.itemLabel} ${index + 1} 標題`"
                      :max="40"
                      required
                      :error="errorFor(sectionPath(currentPage.key, section.key))(`${field.key}.${index}.title`)"
                    />
                    <CountedField
                      v-model="item.body"
                      label="內文"
                      :max="300"
                      multiline
                      :error="errorFor(sectionPath(currentPage.key, section.key))(`${field.key}.${index}.body`)"
                    />
                  </div>
                </template>
              </SortableList>
              <button
                type="button"
                class="btn secondary add-btn"
                :disabled="data.pages[currentPage.key][section.key][field.key].length >= field.limit"
                @click="addCard(data.pages[currentPage.key][section.key][field.key], field.numbered ? 'step' : 'card')"
              >
                ＋ 新增{{ field.itemLabel }}
              </button>
            </div>
          </template>
        </SectionCard>
      </div>

      <DraftSaveBar
        class="pages-save-bar"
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
.panel.pages-editor { max-width: 1080px; }
.pages-layout { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 20px; margin-top: 16px; align-items: start; }
.page-picker { position: sticky; top: 16px; display: grid; gap: 4px; }
.page-picker button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: none;
  color: var(--a-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.page-picker button:hover { background: rgba(189, 146, 82, 0.12); }
.page-picker button.active { border-color: var(--a-line); background: var(--a-soft); color: var(--a-gold-dark); box-shadow: inset 3px 0 0 var(--a-gold); }
.page-sections { display: grid; gap: 12px; min-width: 0; }
.card-fields { display: grid; gap: 10px; }
.pages-layout .add-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.pages-save-bar { grid-column: 1 / -1; }
@media (max-width: 800px) {
  .pages-layout { grid-template-columns: 1fr; }
  .page-picker { position: static; display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; }
  .page-picker button { flex: none; border-color: var(--a-line); }
}
</style>
