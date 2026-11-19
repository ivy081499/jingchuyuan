<script setup>
// Reorderable list used by editors (menus, social links, later services / FAQ / testimonials).
// - up / down buttons (keyboard + touch friendly) and mouse drag-and-drop
// - optional remove button (with confirmation text)
// - the default slot renders one item: <template #default="{ item, index }">
import { ref } from "vue";

const props = defineProps({
  modelValue: { type: Array, required: true },
  itemKey: { type: String, default: "id" },
  removable: { type: Boolean, default: true },
  removeConfirm: { type: String, default: "確定要移除這一項嗎？" },
  emptyText: { type: String, default: "目前沒有項目" },
});
const emit = defineEmits(["update:modelValue"]);

const dragFrom = ref(-1);
const dragOver = ref(-1);

function move(from, to) {
  if (to < 0 || to >= props.modelValue.length || from === to) return;
  const next = [...props.modelValue];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  emit("update:modelValue", next);
}

function remove(index) {
  if (props.removeConfirm && !window.confirm(props.removeConfirm)) return;
  emit(
    "update:modelValue",
    props.modelValue.filter((_, i) => i !== index),
  );
}

function onDragStart(index, event) {
  dragFrom.value = index;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", String(index));
}
function onDrop(index) {
  if (dragFrom.value >= 0) move(dragFrom.value, index);
  dragFrom.value = dragOver.value = -1;
}
function onDragEnd() {
  dragFrom.value = dragOver.value = -1;
}
</script>

<template>
  <p v-if="props.modelValue.length === 0" class="sortable-empty">{{ props.emptyText }}</p>
  <ol v-else class="sortable">
    <li
      v-for="(item, index) in props.modelValue"
      :key="item[props.itemKey] ?? index"
      class="sortable-item"
      :class="{ dragging: dragFrom === index, 'drop-target': dragOver === index && dragFrom !== index }"
      @dragover.prevent="dragOver = index"
      @dragleave="dragOver = dragOver === index ? -1 : dragOver"
      @drop.prevent="onDrop(index)"
    >
      <div class="sortable-controls">
        <span class="drag-handle" draggable="true" title="拖曳排序" aria-hidden="true" @dragstart="onDragStart(index, $event)" @dragend="onDragEnd">⋮⋮</span>
        <button type="button" class="icon-btn" :disabled="index === 0" :aria-label="`第 ${index + 1} 項上移`" @click="move(index, index - 1)">↑</button>
        <button
          type="button"
          class="icon-btn"
          :disabled="index === props.modelValue.length - 1"
          :aria-label="`第 ${index + 1} 項下移`"
          @click="move(index, index + 1)"
        >
          ↓
        </button>
      </div>
      <div class="sortable-body">
        <slot :item="item" :index="index"></slot>
      </div>
      <button v-if="props.removable" type="button" class="icon-btn remove" :aria-label="`移除第 ${index + 1} 項`" @click="remove(index)">✕</button>
    </li>
  </ol>
</template>

<style>
.sortable { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.sortable-empty { margin: 0; padding: 14px; border: 1px dashed var(--a-line); color: var(--a-muted); font-size: 14px; text-align: center; }
.sortable-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 10px;
  align-items: start;
  padding: 12px;
  border: 1px solid var(--a-line);
  border-radius: 4px;
  background: #fff;
}
.sortable-item.dragging { opacity: 0.5; }
.sortable-item.drop-target { border-color: var(--a-gold); box-shadow: 0 0 0 2px rgba(189, 146, 82, 0.25); }
.sortable-controls { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.drag-handle { padding: 2px 6px; color: var(--a-muted); letter-spacing: -2px; cursor: grab; user-select: none; }
.sortable-body { min-width: 0; }
.icon-btn {
  min-width: 36px;
  min-height: 36px;
  border: 1px solid var(--a-line);
  border-radius: 3px;
  background: var(--a-soft);
  color: var(--a-text);
  font: inherit;
  cursor: pointer;
}
.icon-btn:hover:not(:disabled) { border-color: var(--a-gold); color: var(--a-gold-dark); }
.icon-btn:disabled { opacity: 0.35; cursor: default; }
.icon-btn.remove:hover { border-color: var(--a-danger); color: var(--a-danger); }

@media (hover: none) {
  .drag-handle { display: none; }
  .icon-btn { min-width: 44px; min-height: 44px; }
}
@media (max-width: 520px) {
  .sortable-item { grid-template-columns: minmax(0, 1fr) auto; padding: 10px; }
  .sortable-controls { grid-column: 2; grid-row: 1; flex-direction: row; }
  .sortable-body { grid-column: 1 / -1; grid-row: 2; }
  .icon-btn.remove { grid-column: 1; grid-row: 1; justify-self: start; }
}
</style>
