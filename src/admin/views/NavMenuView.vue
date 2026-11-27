<script setup>
// M06 選單管理 — edits the `nav` draft module (main menu + footer menu).
// Hidden / archived custom pages can't be added (blocked here and by the API).
import { computed, onMounted, ref } from "vue";
import { z } from "zod";
import { FIXED_PAGE_KEYS, navItemSchema } from "../../lib/content/schema.js";
import { api } from "../api.js";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import SortableList from "../components/SortableList.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("nav", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const PAGE_LABELS = { home: "首頁", service: "服務方案", about: "緣起", faq: "常見問題", contact: "聯絡預約" };
const KIND_LABELS = { page: "固定頁面", custom: "自訂頁面", url: "連結" };
const STATUS_LABELS = { draft: "未上線", published: "已上線", archived: "已封存" };
const MENUS = [
  { key: "nav", label: "主選單", hint: "顯示在網站上方。" },
  { key: "footerNav", label: "頁尾選單", hint: "顯示在網站最下方，和主選單分開設定。" },
];

// Custom pages come from their own draft; only published ones may be linked.
const customPages = ref([]);
onMounted(async () => {
  const result = await api("/drafts/custom_pages");
  if (result.status === 401) return emit("unauthorized");
  if (result.ok) customPages.value = result.data.draft.data.customPages;
});
const liveCustomPages = computed(() => customPages.value.filter((page) => page.status === "published"));
const isLive = (slug) => liveCustomPages.value.some((page) => page.slug === slug);
const customPageLabel = (slug) => {
  const page = customPages.value.find((p) => p.slug === slug);
  return page ? `${page.title}（/${page.slug}/）` : `/${slug}/`;
};

const moduleSchema = z.object({ nav: z.array(navItemSchema), footerNav: z.array(navItemSchema) });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  const errors = result.success ? {} : issuesToErrors(result.error.issues);
  for (const menu of MENUS) {
    data.value[menu.key].forEach((item, index) => {
      if (item.kind === "custom" && !isLive(item.slug)) errors[`${menu.key}.${index}.slug`] ??= "這個頁面未上線或已封存，不能放在選單裡，請改選其他頁面或移除";
    });
  }
  return errors;
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (menu, index, field) => errors.value[`${menu}.${index}.${field}`] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

const newId = (kind) => `${kind}-${Date.now().toString(36)}`;
function addItem(menu, kind) {
  const list = data.value[menu];
  if (kind === "page") list.push({ id: newId("page"), kind, page: "home", label: PAGE_LABELS.home, visible: true });
  if (kind === "custom") {
    const page = liveCustomPages.value[0];
    if (!page) return;
    list.push({ id: newId("custom"), kind, slug: page.slug, label: page.title.slice(0, 20), visible: true });
  }
  if (kind === "url") list.push({ id: newId("url"), kind, url: "https://", label: "", visible: true });
}
</script>

<template>
  <section class="panel editor">
    <h1>選單</h1>
    <p class="muted">可改名、排序、隱藏項目。修改後按「儲存草稿」；要等「發布」後才會出現在網站上。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent="draft.save()">
      <fieldset v-for="menu in MENUS" :key="menu.key">
        <legend>{{ menu.label }}</legend>
        <p class="hint">{{ menu.hint }}</p>
        <SortableList v-model="data[menu.key]" remove-confirm="確定要從選單移除這一項嗎？" empty-text="選單目前是空的">
          <template #default="{ item, index }">
            <div class="nav-item" :class="{ 'is-hidden': !item.visible }">
              <div class="nav-item-head">
                <span class="kind-tag">{{ KIND_LABELS[item.kind] }}</span>
                <label class="toggle inline"><input v-model="item.visible" type="checkbox" />顯示</label>
              </div>
              <div class="field-pair">
                <CountedField v-model="item.label" label="顯示名稱" :max="20" required :error="err(menu.key, index, 'label')" />

                <div v-if="item.kind === 'page'" class="field">
                  <label :for="`${menu.key}-${item.id}-page`">連到</label>
                  <select :id="`${menu.key}-${item.id}-page`" v-model="item.page">
                    <option v-for="key in FIXED_PAGE_KEYS" :key="key" :value="key">{{ PAGE_LABELS[key] }}</option>
                  </select>
                </div>

                <div v-else-if="item.kind === 'custom'" class="field" :class="{ invalid: err(menu.key, index, 'slug') }">
                  <label :for="`${menu.key}-${item.id}-slug`">連到</label>
                  <select :id="`${menu.key}-${item.id}-slug`" v-model="item.slug">
                    <option v-if="!isLive(item.slug)" :value="item.slug" disabled>{{ customPageLabel(item.slug) }}（不可使用）</option>
                    <option v-for="page in liveCustomPages" :key="page.id" :value="page.slug">{{ page.title }}（/{{ page.slug }}/）</option>
                  </select>
                  <p v-if="err(menu.key, index, 'slug')" class="field-error">{{ err(menu.key, index, "slug") }}</p>
                </div>

                <CountedField
                  v-else
                  v-model="item.url"
                  label="網址"
                  type="url"
                  inputmode="url"
                  required
                  hint="外部網址須以 https:// 開頭；站內頁面可填 / 開頭的路徑"
                  :error="err(menu.key, index, 'url') && '網址格式不正確'"
                />
              </div>
            </div>
          </template>
        </SortableList>

        <div class="add-row">
          <button type="button" class="btn secondary" @click="addItem(menu.key, 'page')">＋ 固定頁面</button>
          <button type="button" class="btn secondary" :disabled="liveCustomPages.length === 0" @click="addItem(menu.key, 'custom')">＋ 自訂頁面</button>
          <button type="button" class="btn secondary" @click="addItem(menu.key, 'url')">＋ 外部連結</button>
        </div>
        <p v-if="liveCustomPages.length === 0" class="hint">目前沒有已上線的自訂頁面；未上線或封存的頁面不能加入選單。</p>
      </fieldset>

      <p class="hint">
        自訂頁面狀態：
        <template v-if="customPages.length === 0">尚未建立自訂頁面。</template>
        <span v-for="page in customPages" :key="page.id" class="status-chip">{{ page.title }}：{{ STATUS_LABELS[page.status] }}</span>
      </p>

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
.nav-item { display: grid; gap: 10px; }
.nav-item.is-hidden .field input, .nav-item.is-hidden .field select { color: var(--a-muted); background: var(--a-soft); }
.nav-item-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.kind-tag { padding: 2px 8px; border: 1px solid var(--a-line); border-radius: 999px; color: var(--a-muted); font-size: 12px; }
.toggle.inline { min-height: 32px; margin-top: 0; }
.add-row { display: flex; flex-wrap: wrap; gap: 8px; }
.add-row .btn { min-height: 40px; padding: 8px 14px; }
.add-row .btn:disabled { opacity: 0.45; cursor: not-allowed; }
.status-chip { display: inline-block; margin: 2px 8px 2px 0; }
</style>
