<script setup>
// M10 常見問題 — edits the `faqs` draft module.
import { computed } from "vue";
import { z } from "zod";
import { faqSchema } from "../../lib/content/schema.js";
import CollectionEditor from "../components/CollectionEditor.vue";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("faqs", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const moduleSchema = z.object({ faqs: z.array(faqSchema) });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  return result.success ? {} : issuesToErrors(result.error.issues);
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (index, field) => errors.value[`faqs.${index}.${field}`] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

const newFaq = () => ({ id: `faq-${Date.now().toString(36)}`, question: "", answer: "", visible: false, archived: false });
</script>

<template>
  <section class="panel editor">
    <h1>常見問題</h1>
    <p class="muted">點問題展開編輯，可拖拉或用箭頭調整順序。不需要的問答請「封存」，之後可以還原。修改後按「儲存草稿」；要等「發布」後才會出現在網站上。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent="draft.save()">
      <CollectionEditor v-model="data.faqs" list-key="faqs" item-name="問答" :errors="errors" :title="(faq) => faq.question" :new-item="newFaq">
        <template #badges="{ item }">
          <span class="badge" :class="{ on: item.visible }">{{ item.visible ? "顯示中" : "隱藏" }}</span>
        </template>
        <template #editor="{ item, index }">
          <CountedField v-model="item.question" label="問題" :max="60" required :error="err(index, 'question')" />
          <CountedField v-model="item.answer" label="答案" :max="500" required multiline :rows="5" :error="err(index, 'answer')" />
          <div class="toggle-row">
            <label class="toggle"><input v-model="item.visible" type="checkbox" />顯示在常見問題頁</label>
          </div>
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
