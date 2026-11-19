<script setup>
// Image reference editor: pick from the media library (M12) + alt / placeholder text for this spot.
import CountedField from "./CountedField.vue";
import ImageSrcField from "./ImageSrcField.vue";

const props = defineProps({
  modelValue: { type: Object, required: true }, // { src, alt, label } — edited in place
  legend: { type: String, default: "圖片" },
  errorFor: { type: Function, required: true }, // field => message
});

// Picking an image fills in its library description when this spot has none yet.
function onPicked(item) {
  if (!props.modelValue.alt.trim()) props.modelValue.alt = item.alt;
}
</script>

<template>
  <div class="sub-group">
    <p class="sub-group-label">{{ props.legend }}</p>
    <ImageSrcField v-model="props.modelValue.src" label="圖片" required :error="props.errorFor('src')" @picked="onPicked" />
    <div class="field-pair">
      <CountedField v-model="props.modelValue.alt" label="圖片說明文字" :max="120" required hint="給看不到圖片的人與搜尋引擎" :error="props.errorFor('alt')" />
      <CountedField v-model="props.modelValue.label" label="圖片載入前顯示的文字" :max="40" :error="props.errorFor('label')" />
    </div>
  </div>
</template>
