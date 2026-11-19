<script setup>
// Simple modal dialog: backdrop, Esc / ✕ to close, focus moved into the dialog while open.
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps({
  title: { type: String, required: true },
  wide: { type: Boolean, default: false },
});
const emit = defineEmits(["close"]);
const panel = ref(null);
let previousFocus = null;

const onKey = (event) => {
  if (event.key === "Escape") emit("close");
};
onMounted(async () => {
  previousFocus = document.activeElement;
  document.addEventListener("keydown", onKey);
  document.body.style.overflow = "hidden";
  await nextTick();
  panel.value?.focus();
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKey);
  document.body.style.overflow = "";
  previousFocus?.focus?.();
});
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div ref="panel" class="modal" :class="{ wide: props.wide }" role="dialog" aria-modal="true" :aria-label="props.title" tabindex="-1">
      <div class="modal-head">
        <h2>{{ props.title }}</h2>
        <button type="button" class="modal-close" aria-label="關閉" @click="emit('close')">✕</button>
      </div>
      <div class="modal-body"><slot /></div>
    </div>
  </div>
</template>

<style>
.modal-backdrop { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 16px; background: rgba(48, 43, 37, 0.45); }
.modal { display: flex; flex-direction: column; width: min(620px, 100%); max-height: calc(100vh - 32px); border-radius: 4px; background: var(--a-surface); box-shadow: 0 10px 40px rgba(0, 0, 0, 0.2); outline: none; }
.modal.wide { width: min(1000px, 100%); }
.modal-head { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--a-line); }
.modal-head h2 { margin: 0; color: var(--a-gold-dark); font-size: 18px; font-weight: 500; }
.modal-close { min-width: 44px; min-height: 44px; margin-left: auto; border: 0; background: none; font-size: 18px; cursor: pointer; }
.modal-body { display: grid; gap: 14px; padding: 16px 18px 20px; overflow-y: auto; }
@media (max-width: 600px) {
  .modal-backdrop { padding: 0; place-items: stretch; }
  .modal, .modal.wide { width: 100%; max-height: 100vh; height: 100%; border-radius: 0; }
  .modal-body { padding: 14px 12px 20px; }
}
</style>
