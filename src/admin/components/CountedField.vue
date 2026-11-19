<script setup>
// Text input / textarea with a character counter and inline error.
// The counter uses String.length, the same measure as the schema's max().
import { computed, useId } from "vue";

const props = defineProps({
  modelValue: { type: String, default: "" },
  label: { type: String, required: true },
  max: { type: Number, default: 0 },
  required: { type: Boolean, default: false },
  multiline: { type: Boolean, default: false },
  rows: { type: Number, default: 3 },
  type: { type: String, default: "text" },
  placeholder: { type: String, default: "" },
  hint: { type: String, default: "" },
  error: { type: String, default: "" },
  inputmode: { type: String, default: undefined },
});
const emit = defineEmits(["update:modelValue"]);

const id = useId();
const length = computed(() => props.modelValue.length);
const over = computed(() => props.max > 0 && length.value > props.max);
const missing = computed(() => props.required && !props.modelValue.trim());
const message = computed(() => {
  if (over.value) return `超過 ${length.value - props.max} 字，最多 ${props.max} 字`;
  if (missing.value) return "必填";
  return props.error;
});
const describedBy = computed(() => [props.hint && `${id}-hint`, message.value && `${id}-error`].filter(Boolean).join(" ") || undefined);
</script>

<template>
  <div class="field" :class="{ invalid: Boolean(message) }">
    <div class="field-head">
      <label :for="id">{{ props.label }}<span v-if="props.required" class="req" aria-hidden="true">＊</span></label>
      <span v-if="props.max" class="counter" :class="{ over }" aria-live="polite">{{ length }} / {{ props.max }}</span>
    </div>
    <textarea
      v-if="props.multiline"
      :id="id"
      :value="props.modelValue"
      :rows="props.rows"
      :placeholder="props.placeholder"
      :aria-invalid="Boolean(message)"
      :aria-describedby="describedBy"
      :required="props.required"
      @input="emit('update:modelValue', $event.target.value)"
    ></textarea>
    <input
      v-else
      :id="id"
      :type="props.type"
      :value="props.modelValue"
      :placeholder="props.placeholder"
      :inputmode="props.inputmode"
      :aria-invalid="Boolean(message)"
      :aria-describedby="describedBy"
      :required="props.required"
      @input="emit('update:modelValue', $event.target.value)"
    />
    <p v-if="props.hint" :id="`${id}-hint`" class="field-hint">{{ props.hint }}</p>
    <p v-if="message" :id="`${id}-error`" class="field-error">{{ message }}</p>
  </div>
</template>

<style>
.field { display: grid; gap: 6px; min-width: 0; }
.field-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 14px; }
.field-head .req { margin-left: 2px; color: var(--a-danger); }
.counter { flex: none; color: var(--a-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.counter.over { color: var(--a-danger); font-weight: 600; }
.field input, .field textarea, .field select {
  width: 100%;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--a-line);
  border-radius: 3px;
  background: #fff;
  color: var(--a-text);
  font: inherit;
}
.field textarea { resize: vertical; line-height: 1.6; }
.field input:focus, .field textarea:focus, .field select:focus { outline: 2px solid rgba(189, 146, 82, 0.35); border-color: var(--a-gold); }
.field.invalid input, .field.invalid textarea, .field.invalid select { border-color: var(--a-danger); }
.field-hint { margin: 0; color: var(--a-muted); font-size: 13px; }
.field-error { margin: 0; color: var(--a-danger); font-size: 13px; }
</style>
