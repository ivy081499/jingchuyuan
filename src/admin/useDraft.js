// Load / edit / save one content draft module (spec M16) for an editor screen.
// - `data` is the editable copy; `dirty` compares it with the last loaded/saved copy
// - save() sends the revision; a 409 sets `conflict` instead of overwriting
// - server validation issues end up in `serverErrors` keyed by path ("site.brandName")
// - registers the unsaved-changes guard while the screen is mounted
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "./api.js";
import { notifyDraftsChanged } from "./publish.js";
import { setUnsavedGuard } from "./unsaved.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

/** zod issues → { "a.b.0.c": "message" } (first message per path wins). */
export function issuesToErrors(issues) {
  const errors = {};
  for (const issue of issues || []) {
    const path = Array.isArray(issue.path) ? issue.path.join(".") : String(issue.path ?? "");
    errors[path] ??= issue.message;
  }
  return errors;
}

export function useDraft(key, { onUnauthorized } = {}) {
  const loading = ref(true);
  const loadError = ref("");
  const data = ref(null);
  const revision = ref(0);
  const updatedAt = ref(0);
  const updatedBy = ref(null);
  const saving = ref(false);
  const error = ref("");
  const notice = ref("");
  const conflict = ref(false);
  const serverErrors = ref({});
  const savedJson = ref("");
  const published = ref(null); // the module as currently on the website (latest published version)

  // Server-side issues describe the data as it was sent; drop them once it is edited.
  watch(data, () => (serverErrors.value = {}), { deep: true });

  const dirty = computed(() => data.value !== null && JSON.stringify(data.value) !== savedJson.value);

  function apply(draft) {
    data.value = clone(draft.data);
    savedJson.value = JSON.stringify(data.value);
    revision.value = draft.revision;
    updatedAt.value = draft.updatedAt;
    updatedBy.value = draft.updatedBy;
  }

  async function load() {
    loading.value = true;
    loadError.value = error.value = notice.value = "";
    conflict.value = false;
    serverErrors.value = {};
    const result = await api(`/drafts/${key}`);
    loading.value = false;
    if (result.status === 401) return onUnauthorized?.();
    if (!result.ok) {
      loadError.value = result.data.message;
      return;
    }
    published.value = result.data.published ?? null;
    apply(result.data.draft);
  }

  async function save() {
    if (saving.value || !data.value) return false;
    saving.value = true;
    error.value = notice.value = "";
    serverErrors.value = {};
    const result = await api(`/drafts/${key}`, { method: "PUT", body: { revision: revision.value, data: data.value } });
    saving.value = false;
    if (result.status === 401) {
      onUnauthorized?.();
      return false;
    }
    if (result.status === 409) conflict.value = true;
    if (result.status === 400 && result.data.issues) serverErrors.value = issuesToErrors(result.data.issues);
    if (!result.ok) {
      error.value = result.data.message;
      return false;
    }
    apply(result.data.draft);
    notice.value = result.data.message || "已儲存草稿";
    notifyDraftsChanged();
    return true;
  }

  /** Reload from the server, discarding local edits (asks first when there are any). */
  async function reload() {
    if (dirty.value && !window.confirm("重新載入會放棄目前尚未儲存的修改，確定嗎？")) return;
    await load();
  }

  let unregister = null;
  onMounted(() => {
    unregister = setUnsavedGuard(() => dirty.value);
    load();
  });
  onBeforeUnmount(() => unregister?.());

  return { loading, loadError, data, published, revision, updatedAt, updatedBy, saving, error, notice, conflict, serverErrors, dirty, load, save, reload };
}
