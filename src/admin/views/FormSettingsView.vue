<script setup>
// M14 表單設定 (super admin).
// A. 表單欄位：the `contact_form` draft (labels, hints, limits, options). The page and the form API both use the
//    PUBLISHED version, so changes take effect on 發布 — the limits in the form always match what the server accepts.
// B. 通知與訊息：recipients, subject, success / failure messages (form_settings) — take effect immediately.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { z } from "zod";
import { contactFormSchema } from "../../lib/content/schema.js";
import { api } from "../api.js";
import CountedField from "../components/CountedField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import SortableList from "../components/SortableList.vue";
import { formatDateTime } from "../publish.js";
import { setUnsavedGuard } from "../unsaved.js";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const onUnauthorized = () => emit("unauthorized");

// ---------- A. form text (draft) ----------
const draft = useDraft("contact_form", { onUnauthorized });
const { data } = draft;
const form = computed(() => data.value?.contactForm);

const moduleSchema = z.object({ contactForm: contactFormSchema });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  return result.success ? {} : issuesToErrors(result.error.issues);
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (path) => errors.value[`contactForm.${path}`] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

// SortableList needs objects with ids; keep a local list in sync with the string array.
let optionSeq = 0;
const methodOptions = ref([]);
watch(
  () => form.value?.method.options,
  (options) => {
    if (!options) return;
    const current = methodOptions.value.map((o) => o.text);
    if (JSON.stringify(current) !== JSON.stringify(options)) methodOptions.value = options.map((text) => ({ id: `o${++optionSeq}`, text }));
  },
  { immediate: true },
);
watch(
  methodOptions,
  (list) => {
    if (form.value) form.value.method.options = list.map((o) => o.text);
  },
  { deep: true },
);
const addMethodOption = () => methodOptions.value.push({ id: `o${++optionSeq}`, text: "" });

const limitField = (key) => ({
  get: () => form.value?.[key].maxLength ?? 1,
  set: (value) => {
    if (form.value) form.value[key].maxLength = Number.isFinite(value) ? value : 0;
  },
});
const nameMax = computed(limitField("name"));
const contactMax = computed(limitField("contact"));
const messageMax = computed(limitField("message"));

// ---------- B. notification settings ----------
const settings = ref(null);
const savedSettingsJson = ref("");
const settingsLoading = ref(true);
const settingsError = ref("");
const settingsNotice = ref("");
const settingsIssues = ref({});
const settingsSaving = ref(false);
const envRecipientConfigured = ref(false);
const testing = ref(false);
const testMessage = ref("");
const testError = ref("");

const settingsDirty = computed(() => settings.value !== null && JSON.stringify(editableSettings()) !== savedSettingsJson.value);
function editableSettings() {
  const s = settings.value;
  return { recipients: s.recipients.map((r) => r.text.trim()).filter(Boolean), subject: s.subject, successMessage: s.successMessage, failureMessage: s.failureMessage };
}
function applySettings(view) {
  settings.value = {
    recipients: (view.recipients.length ? view.recipients : [""]).map((text) => ({ id: `r${++optionSeq}`, text })),
    subject: view.subject,
    successMessage: view.successMessage,
    failureMessage: view.failureMessage,
    stored: view.stored,
    updatedAt: view.updatedAt,
  };
  savedSettingsJson.value = JSON.stringify(editableSettings());
}

async function loadSettings() {
  settingsLoading.value = true;
  settingsError.value = "";
  const result = await api("/form-settings");
  settingsLoading.value = false;
  if (result.status === 401) return onUnauthorized();
  if (!result.ok) {
    settingsError.value = result.data.message;
    return;
  }
  envRecipientConfigured.value = result.data.envRecipientConfigured;
  applySettings(result.data.settings);
}

async function saveSettings() {
  if (settingsSaving.value) return;
  settingsSaving.value = true;
  settingsError.value = settingsNotice.value = testMessage.value = testError.value = "";
  settingsIssues.value = {};
  const result = await api("/form-settings", { method: "PUT", body: editableSettings() });
  settingsSaving.value = false;
  if (result.status === 401) return onUnauthorized();
  if (!result.ok) {
    settingsError.value = result.data.message;
    if (result.data.issues) settingsIssues.value = Object.fromEntries(result.data.issues.map((i) => [i.field, i.message]));
    return;
  }
  applySettings(result.data.settings);
  settingsNotice.value = result.data.message;
}

async function sendTest() {
  if (settingsDirty.value) {
    testError.value = "請先儲存設定，再寄測試信";
    return;
  }
  testing.value = true;
  testMessage.value = testError.value = "";
  const result = await api("/form-settings/test-email", { method: "POST" });
  testing.value = false;
  if (result.status === 401) return onUnauthorized();
  if (!result.ok) testError.value = result.data.message;
  else testMessage.value = result.data.message;
}

const addRecipient = () => settings.value.recipients.push({ id: `r${++optionSeq}`, text: "" });

let unregister = null;
onMounted(() => {
  // Registered after useDraft's guard, so this one (covering both sections) wins.
  unregister = setUnsavedGuard(() => draft.dirty.value || settingsDirty.value);
  loadSettings();
});
onBeforeUnmount(() => unregister?.());
</script>

<template>
  <section class="panel editor form-settings">
    <h1>表單設定</h1>
    <p class="muted">聯絡頁表單的欄位文字、字數上限、選項，以及通知信與送出訊息。</p>

    <h2 class="fs-heading">一、表單欄位（發布後生效）</h2>
    <p class="hint">
      欄位文字、字數上限與選項在「發布」後同時更新網站表單與表單檢查，兩邊永遠一致。「想詢問的服務」的選項來自「服務項目」中上架且勾選出現在表單的服務。
    </p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>
    <form v-else-if="form" class="editor-form" novalidate @submit.prevent="draft.save()">
      <fieldset>
        <legend>姓名或暱稱（必填）</legend>
        <CountedField v-model="form.name.label" label="欄位名稱" :max="20" required :error="err('name.label')" />
        <CountedField v-model="form.name.placeholder" label="提示文字" :max="60" :error="err('name.placeholder')" />
        <label class="fs-number">字數上限（1～1000）<input v-model.number="nameMax" type="number" min="1" max="1000" step="1" /></label>
        <p v-if="err('name.maxLength')" class="field-error">字數上限請填 1～1000 的整數</p>
      </fieldset>

      <fieldset>
        <legend>想詢問的服務（必填）</legend>
        <CountedField v-model="form.service.label" label="欄位名稱" :max="20" required :error="err('service.label')" />
        <CountedField v-model="form.service.emptyOption" label="未選擇時顯示" :max="20" required :error="err('service.emptyOption')" />
        <CountedField v-model="form.service.fallbackOption" label="最後一個固定選項" :max="30" required :error="err('service.fallbackOption')" />
      </fieldset>

      <fieldset>
        <legend>偏好的聯絡方式（必填）</legend>
        <CountedField v-model="form.method.label" label="欄位名稱" :max="20" required :error="err('method.label')" />
        <CountedField v-model="form.method.emptyOption" label="未選擇時顯示" :max="20" required :error="err('method.emptyOption')" />
        <p class="hint">選項（可拖拉排序）</p>
        <SortableList v-model="methodOptions" remove-confirm="確定要移除這個選項嗎？" empty-text="至少需要一個選項">
          <template #default="{ item, index }">
            <CountedField v-model="item.text" :label="`選項 ${index + 1}`" :max="20" required :error="err(`method.options.${index}`)" />
          </template>
        </SortableList>
        <p v-if="err('method.options')" class="field-error">至少需要一個選項</p>
        <button type="button" class="btn secondary add-btn" @click="addMethodOption">＋ 新增選項</button>
      </fieldset>

      <fieldset>
        <legend>聯絡資料（必填）</legend>
        <CountedField v-model="form.contact.label" label="欄位名稱" :max="20" required :error="err('contact.label')" />
        <CountedField v-model="form.contact.placeholder" label="提示文字" :max="60" :error="err('contact.placeholder')" />
        <label class="fs-number">字數上限（1～1000）<input v-model.number="contactMax" type="number" min="1" max="1000" step="1" /></label>
        <p v-if="err('contact.maxLength')" class="field-error">字數上限請填 1～1000 的整數</p>
      </fieldset>

      <fieldset>
        <legend>想聊的方向</legend>
        <CountedField v-model="form.message.label" label="欄位名稱" :max="20" required :error="err('message.label')" />
        <CountedField v-model="form.message.placeholder" label="提示文字" :max="60" :error="err('message.placeholder')" />
        <label class="fs-number">字數上限（1～1000）<input v-model.number="messageMax" type="number" min="1" max="1000" step="1" /></label>
        <p v-if="err('message.maxLength')" class="field-error">字數上限請填 1～1000 的整數</p>
        <label class="check-row"><input v-model="form.message.required" type="checkbox" />設為必填</label>
      </fieldset>

      <fieldset>
        <legend>送出按鈕與連線提示</legend>
        <CountedField v-model="form.submitLabel" label="按鈕文字" :max="20" required :error="err('submitLabel')" />
        <CountedField v-model="form.offlineMessage" label="連線失敗提示" :max="200" multiline :rows="2" :error="err('offlineMessage')"
          hint="訪客無法收到網站回應時顯示。留空會使用預設文字。"
          placeholder="表單暫時無法送出，請稍後再試，或直接透過 LINE 聯絡。" />
      </fieldset>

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

    <h2 class="fs-heading">二、通知與訊息（儲存後立即生效）</h2>
    <p v-if="settingsLoading" class="muted">載入中…</p>
    <form v-else-if="settings" class="editor-form" novalidate @submit.prevent="saveSettings">
      <fieldset>
        <legend>通知收件信箱（1～3 個）</legend>
        <p v-if="!settings.stored" class="hint">
          目前尚未設定，通知信寄到{{ envRecipientConfigured ? "主機環境設定的收件信箱" : "系統預設收件信箱" }}。
        </p>
        <div v-for="(item, index) in settings.recipients" :key="item.id" class="fs-recipient">
          <CountedField v-model="item.text" :label="`收件信箱 ${index + 1}`" type="email" inputmode="email" :max="254" :error="settingsIssues[`recipients.${index}`] || ''" />
          <button v-if="settings.recipients.length > 1" type="button" class="btn secondary" @click="settings.recipients.splice(index, 1)">移除</button>
        </div>
        <p v-if="settingsIssues.recipients" class="field-error">{{ settingsIssues.recipients }}</p>
        <button v-if="settings.recipients.length < 3" type="button" class="btn secondary add-btn" @click="addRecipient">＋ 新增收件信箱</button>
      </fieldset>

      <fieldset>
        <legend>通知信與訊息</legend>
        <CountedField v-model="settings.subject" label="通知信主旨" :max="100" required :error="settingsIssues.subject || ''" />
        <CountedField v-model="settings.successMessage" label="送出成功時顯示" :max="100" required :error="settingsIssues.successMessage || ''" />
        <CountedField v-model="settings.failureMessage" label="送出失敗時顯示" :max="200" multiline :rows="2" required :error="settingsIssues.failureMessage || ''" />
      </fieldset>

      <p v-if="settingsError" class="alert" role="alert">{{ settingsError }}</p>
      <p v-else-if="settingsNotice && !settingsDirty" class="notice" role="status">{{ settingsNotice }}</p>
      <p v-if="settings.updatedAt" class="muted fs-updated">最後儲存：{{ formatDateTime(settings.updatedAt) }}</p>
      <div class="fs-actions">
        <button type="submit" class="btn" :disabled="settingsSaving || !settingsDirty">{{ settingsSaving ? "儲存中…" : "儲存設定" }}</button>
        <button type="button" class="btn secondary" :disabled="testing || !settings.stored" @click="sendTest">{{ testing ? "寄送中…" : "寄測試信" }}</button>
      </div>
      <p v-if="testError" class="alert" role="alert">{{ testError }}</p>
      <p v-else-if="testMessage" class="notice" role="status">{{ testMessage }}</p>
    </form>
    <p v-else-if="settingsError" class="alert" role="alert">
      {{ settingsError }} <button type="button" class="link-button" @click="loadSettings">再試一次</button>
    </p>
  </section>
</template>

<style>
.form-settings .fs-heading { margin: 28px 0 6px; color: var(--a-gold-dark); font-size: 18px; font-weight: 500; }
.form-settings .fs-heading:first-of-type { margin-top: 20px; }
.fs-number { display: grid; gap: 6px; max-width: 220px; font-size: 14px; }
.fs-number input { min-height: 44px; padding: 10px 12px; border: 1px solid var(--a-line); border-radius: 3px; font: inherit; }
.check-row { display: flex; align-items: center; gap: 8px; min-height: 44px; font-size: 14px; }
.check-row input { width: 18px; height: 18px; }
.fs-recipient { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: end; }
.fs-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.fs-updated { margin: 0; font-size: 13px; }
</style>
