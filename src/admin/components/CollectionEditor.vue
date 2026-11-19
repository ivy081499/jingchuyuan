<script setup>
// List editor for services / FAQ / testimonials (spec M09–M11, §7):
// - active items: drag / up-down sort, inline editor that opens per item
// - archive instead of delete; archived items listed separately and can be restored
// - the stored array keeps active items first (in display order), archived after
// Slots get `index` = position in the full array, so error paths ("services.3.name") line up.
import { computed, ref } from "vue";
import SortableList from "./SortableList.vue";

const props = defineProps({
  modelValue: { type: Array, required: true },
  // Prefix of error paths, e.g. "services".
  listKey: { type: String, required: true },
  errors: { type: Object, default: () => ({}) },
  itemName: { type: String, required: true }, // "服務" / "問答" / "回饋"
  title: { type: Function, required: true }, // item => summary title
  newItem: { type: Function, required: true },
});
const emit = defineEmits(["update:modelValue"]);

const active = computed(() => props.modelValue.filter((item) => !item.archived));
const archived = computed(() => props.modelValue.filter((item) => item.archived));
const fullIndex = (item) => props.modelValue.indexOf(item);

const opened = ref(new Set());
const hasErrors = (item) => {
  const prefix = `${props.listKey}.${fullIndex(item)}.`;
  return Object.keys(props.errors).some((path) => path.startsWith(prefix));
};
const isOpen = (item) => opened.value.has(item.id) || hasErrors(item);
function toggle(item) {
  const next = new Set(opened.value);
  if (next.has(item.id)) next.delete(item.id);
  else next.add(item.id);
  opened.value = next;
}

const setActive = (list) => emit("update:modelValue", [...list, ...archived.value]);

function add() {
  const item = props.newItem();
  opened.value = new Set(opened.value).add(item.id);
  setActive([...active.value, item]);
}

function archive(item) {
  if (!window.confirm(`確定要封存這則${props.itemName}嗎？\n封存後不會出現在網站上，之後可以在「已封存」中還原。`)) return;
  item.archived = true;
  setActive(active.value);
}

function restore(item) {
  if (!window.confirm(`確定要還原這則${props.itemName}嗎？\n還原後會排在列表最後，並維持原本的顯示設定。`)) return;
  const rest = active.value;
  item.archived = false;
  setActive([...rest, item]);
}
</script>

<template>
  <SortableList :model-value="active" :removable="false" :empty-text="`目前沒有${props.itemName}`" @update:model-value="setActive">
    <template #default="{ item }">
      <div class="collection-item">
        <div class="collection-head">
          <button type="button" class="collection-title" :aria-expanded="isOpen(item)" @click="toggle(item)">
            <span>{{ props.title(item) || `（未填寫的${props.itemName}）` }}</span>
            <span class="collection-caret" aria-hidden="true">{{ isOpen(item) ? "▴" : "▾" }}</span>
          </button>
          <span v-if="hasErrors(item)" class="badge danger">需修正</span>
          <slot name="badges" :item="item" :index="fullIndex(item)"></slot>
        </div>
        <div v-if="isOpen(item)" class="collection-editor">
          <slot name="editor" :item="item" :index="fullIndex(item)"></slot>
          <div class="collection-actions">
            <button type="button" class="btn secondary small" @click="toggle(item)">收合</button>
            <button type="button" class="btn secondary small danger" @click="archive(item)">封存</button>
          </div>
        </div>
      </div>
    </template>
  </SortableList>
  <button type="button" class="btn secondary add-btn" @click="add">＋ 新增{{ props.itemName }}</button>

  <details v-if="archived.length" class="archived-list">
    <summary>已封存（{{ archived.length }}）</summary>
    <ul>
      <li v-for="item in archived" :key="item.id">
        <span>{{ props.title(item) || `（未填寫的${props.itemName}）` }}</span>
        <button type="button" class="btn secondary small" @click="restore(item)">還原</button>
      </li>
    </ul>
  </details>
</template>

<style>
.collection-item { display: grid; gap: 12px; }
.collection-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.collection-title {
  display: flex;
  flex: 1 1 200px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--a-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.collection-caret { color: var(--a-muted); }
.collection-editor { display: grid; gap: 12px; padding-top: 12px; border-top: 1px dashed var(--a-line); }
.collection-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.badge { padding: 2px 8px; border: 1px solid var(--a-line); border-radius: 999px; color: var(--a-muted); font-size: 12px; white-space: nowrap; }
.badge.on { border-color: rgba(88, 103, 79, 0.45); color: var(--a-sage-dark); }
.badge.danger { border-color: rgba(150, 67, 54, 0.45); color: var(--a-danger); }
.btn.small { min-height: 40px; padding: 6px 14px; font-size: 14px; }
.btn.secondary.danger { border-color: rgba(150, 67, 54, 0.45); color: var(--a-danger); }
.btn.secondary.danger:hover { background: #fbf1ee; }
.archived-list { padding: 12px; border: 1px dashed var(--a-line); border-radius: 4px; }
.archived-list summary { color: var(--a-muted); cursor: pointer; }
.archived-list ul { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.archived-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--a-muted); }
.toggle-row { display: flex; flex-wrap: wrap; gap: 4px 20px; }
.toggle-row .toggle { margin-top: 0; }
</style>
