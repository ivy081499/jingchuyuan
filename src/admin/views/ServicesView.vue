<script setup>
// M09 服務項目 — edits the `services` draft module.
import { computed } from "vue";
import { z } from "zod";
import { serviceSchema } from "../../lib/content/schema.js";
import CollectionEditor from "../components/CollectionEditor.vue";
import CountedField from "../components/CountedField.vue";
import ImageSrcField from "../components/ImageSrcField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("services", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const moduleSchema = z.object({ services: z.array(serviceSchema) });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  const errors = result.success ? {} : issuesToErrors(result.error.issues);
  // Same rule as the API: names must be unique (archived ones included).
  const seen = new Map();
  data.value.services.forEach((service, index) => {
    const name = service.name.trim();
    if (!name) return;
    if (seen.has(name)) errors[`services.${index}.name`] ??= "已有同名的服務（含已封存），請換一個名稱";
    else seen.set(name, index);
  });
  return errors;
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (index, field) => errors.value[`services.${index}.${field}`] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

const newService = () => ({
  id: `service-${Date.now().toString(36)}`,
  name: "",
  price: "",
  description: "",
  image: null,
  published: false,
  showInForm: true,
  archived: false,
});

// Optional image from the media library (M12); its alt defaults to the library description.
const imageSrc = (service) => service.image?.src ?? "";
function setImageSrc(service, src) {
  service.image = src ? { src, alt: service.image?.alt || service.name.trim() || "服務圖片", label: "" } : null;
}
function onImagePicked(service, item) {
  if (service.image) service.image.alt = item.alt;
}
</script>

<template>
  <section class="panel editor">
    <h1>服務項目</h1>
    <p class="muted">
      點服務名稱展開編輯，可拖拉或用箭頭調整順序。不再提供的服務請「封存」，之後可以還原。修改後按「儲存草稿」；要等「發布」後才會出現在網站上。
    </p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="data" class="editor-form" novalidate @submit.prevent="draft.save()">
      <CollectionEditor
        v-model="data.services"
        list-key="services"
        item-name="服務"
        :errors="errors"
        :title="(service) => service.name"
        :new-item="newService"
      >
        <template #badges="{ item }">
          <span class="badge" :class="{ on: item.published }">{{ item.published ? "上架中" : "未上架" }}</span>
          <span v-if="item.published && item.showInForm" class="badge">表單選項</span>
        </template>
        <template #editor="{ item, index }">
          <div class="field-pair">
            <CountedField v-model="item.name" label="名稱" :max="20" required :error="err(index, 'name')" />
            <CountedField v-model="item.price" label="價格說明" :max="40" placeholder="例：$2,600 / 1 小時" :error="err(index, 'price')" />
          </div>
          <CountedField v-model="item.description" label="介紹" :max="200" required multiline :rows="4" :error="err(index, 'description')" />
          <ImageSrcField
            :model-value="imageSrc(item)"
            label="服務方案頁圖片（選填，置中裁切為 3:2）"
            clearable
            :error="err(index, 'image.src') || err(index, 'image')"
            @update:model-value="setImageSrc(item, $event)"
            @picked="onImagePicked(item, $event)"
          />
          <CountedField v-if="item.image" v-model="item.image.alt" label="圖片替代文字" :max="120" required :error="err(index, 'image.alt')" />
          <div class="toggle-row">
            <label class="toggle"><input v-model="item.published" type="checkbox" />上架（顯示在服務方案頁）</label>
            <label class="toggle"><input v-model="item.showInForm" type="checkbox" />出現在聯絡表單的下拉選單</label>
          </div>
          <p v-if="!item.published && item.showInForm" class="hint">未上架的服務不會出現在表單選單中。</p>
        </template>
      </CollectionEditor>

      <p class="hint">聯絡表單的「想詢問的服務」會自動列出上架中、且勾選「出現在聯絡表單」的服務，最後固定一項「還不確定，想先詢問」。</p>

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
