<script setup>
// M11 心得回饋 — edits the `testimonials` draft module.
// A testimonial can only be shown once consent is recorded (blocked here and by the API).
import { computed } from "vue";
import { z } from "zod";
import { testimonialSchema } from "../../lib/content/schema.js";
import CollectionEditor from "../components/CollectionEditor.vue";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("testimonials", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const moduleSchema = z.object({ testimonials: z.array(testimonialSchema) });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  return result.success ? {} : issuesToErrors(result.error.issues);
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (index, field) => errors.value[`testimonials.${index}.${field}`] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

const shownCount = computed(() => data.value?.testimonials.filter((t) => t.visible && t.consent && !t.archived).length ?? 0);

const newTestimonial = () => ({
  id: `feedback-${Date.now().toString(36)}`,
  name: "",
  body: "",
  date: "",
  consent: false,
  visible: false,
  archived: false,
});

function setConsent(item, value) {
  item.consent = value;
  if (!value) item.visible = false;
}
const summary = (item) => `${item.name.trim() || "匿名"}：${item.body.trim().slice(0, 24)}${item.body.trim().length > 24 ? "…" : ""}`;
</script>

<template>
  <section class="panel editor">
    <h1>心得回饋</h1>
    <p class="muted">點回饋展開編輯，可拖拉或用箭頭調整順序。必須先勾選「已取得當事人同意刊登」才能設為顯示。修改後按「儲存草稿」；要等「發布」後才會出現在網站上。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent="draft.save()">
      <p class="hint">
        目前顯示中的回饋：{{ shownCount }} 則。<template v-if="shownCount === 0">首頁的心得回饋區塊會自動隱藏。</template>
      </p>

      <CollectionEditor
        v-model="data.testimonials"
        list-key="testimonials"
        item-name="回饋"
        :errors="errors"
        :title="(item) => (item.body.trim() ? summary(item) : '')"
        :new-item="newTestimonial"
      >
        <template #badges="{ item }">
          <span class="badge" :class="{ on: item.visible }">{{ item.visible ? "顯示中" : "隱藏" }}</span>
          <span v-if="!item.consent" class="badge">未取得同意</span>
        </template>
        <template #editor="{ item, index }">
          <div class="field-pair">
            <CountedField v-model="item.name" label="稱呼" :max="20" hint="留白＝匿名，網站上不顯示稱呼" :error="err(index, 'name')" />
            <div class="field" :class="{ invalid: err(index, 'date') }">
              <label :for="`${item.id}-date`">日期（選填，有填才顯示）</label>
              <input :id="`${item.id}-date`" v-model="item.date" type="date" />
              <p v-if="err(index, 'date')" class="field-error">日期格式不正確</p>
            </div>
          </div>
          <CountedField v-model="item.body" label="內容" :max="300" required multiline :rows="4" :error="err(index, 'body')" />
          <div class="toggle-row">
            <label class="toggle">
              <input :checked="item.consent" type="checkbox" @change="setConsent(item, $event.target.checked)" />已取得當事人同意刊登
            </label>
            <label class="toggle" :class="{ disabled: !item.consent }">
              <input v-model="item.visible" type="checkbox" :disabled="!item.consent" />顯示在首頁
            </label>
          </div>
          <p v-if="err(index, 'visible')" class="field-error">{{ err(index, "visible") }}</p>
          <p v-else-if="!item.consent" class="hint">尚未取得同意，不能設為顯示。</p>
        </template>
      </CollectionEditor>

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
.toggle.disabled { color: var(--a-muted); }
</style>
