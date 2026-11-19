<script setup>
// Collapsible card for one fixed-page section (spec M07): title, "顯示" switch, error badge.
import { ref, useId } from "vue";

const props = defineProps({
  title: { type: String, required: true },
  note: { type: String, default: "" },
  visible: { type: Boolean, default: true },
  hasErrors: { type: Boolean, default: false },
});
const emit = defineEmits(["update:visible"]);
const open = ref(false);
const id = useId();
</script>

<template>
  <section class="section-card" :class="{ 'is-hidden': !props.visible }">
    <div class="section-card-head">
      <button type="button" class="section-card-title" :aria-expanded="open || props.hasErrors" :aria-controls="id" @click="open = !open">
        <span>{{ props.title }}</span>
        <span class="collection-caret" aria-hidden="true">{{ open || props.hasErrors ? "▴" : "▾" }}</span>
      </button>
      <span v-if="props.hasErrors" class="badge danger">需修正</span>
      <span v-if="!props.visible" class="badge">已隱藏</span>
      <label class="toggle inline"><input type="checkbox" :checked="props.visible" @change="emit('update:visible', $event.target.checked)" />顯示</label>
    </div>
    <div v-if="open || props.hasErrors" :id="id" class="section-card-body">
      <p v-if="props.note" class="hint">{{ props.note }}</p>
      <p v-if="!props.visible" class="hint">這個區塊目前隱藏，網站上不會出現；內容仍會保留。</p>
      <slot></slot>
    </div>
  </section>
</template>

<style>
.section-card { border: 1px solid var(--a-line); border-radius: 4px; background: #fff; }
.section-card.is-hidden { background: var(--a-soft); }
.section-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 14px; }
.section-card-title {
  display: flex;
  flex: 1 1 200px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--a-gold-dark);
  font: inherit;
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}
.section-card-body { display: grid; gap: 14px; padding: 14px; border-top: 1px dashed var(--a-line); }
.sub-group { display: grid; gap: 10px; }
.sub-group-label { margin: 0; color: var(--a-text); font-size: 14px; font-weight: 600; }
</style>
