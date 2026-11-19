<script setup>
// Image reference editor (path input for now; the media library picker comes in a later phase).
import CountedField from "./CountedField.vue";

const props = defineProps({
  modelValue: { type: Object, required: true }, // { src, alt, label } — edited in place
  legend: { type: String, default: "圖片" },
  errorFor: { type: Function, required: true }, // field => message
});
</script>

<template>
  <div class="sub-group">
    <p class="sub-group-label">{{ props.legend }}</p>
    <CountedField
      v-model="props.modelValue.src"
      label="圖片路徑"
      required
      hint="例如 /images/home/hero.webp（媒體庫完成後可直接選圖）"
      :error="props.errorFor('src') && '路徑需以 / 開頭，不能有空白'"
    />
    <div class="field-pair">
      <CountedField v-model="props.modelValue.alt" label="圖片說明文字" :max="120" required hint="給看不到圖片的人與搜尋引擎" :error="props.errorFor('alt')" />
      <CountedField v-model="props.modelValue.label" label="圖片載入前顯示的文字" :max="40" :error="props.errorFor('label')" />
    </div>
  </div>
</template>
