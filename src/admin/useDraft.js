// Load / edit / save one content draft module (spec M16) for an editor screen.
// - `data` is the editable copy; `dirty` compares it with the last loaded/saved copy
// - save() sends the revision; a 409 sets `conflict` instead of overwriting
// - server validation issues end up in `serverErrors` keyed by path ("site.brandName")
// - registers the unsaved-changes guard while the screen is mounted
// - when the session expires (401) unsaved edits are kept in sessionStorage and brought back after signing in
//   again by the same admin, as long as nobody saved the module in the meantime
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "./api.js";
import { notifyDraftsChanged } from "./publish.js";
import { getCurrentUserId, sessionExpired, setUnsavedGuard } from "./unsaved.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

// JSON with sorted object keys, so equal content compares equal regardless of key order.
const canonical = (value) =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object"
      ? `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`
      : JSON.stringify(value ?? null);

const STASH_PREFIX = "admin:unsaved-draft:";
const stashKey = (key) => `${STASH_PREFIX}${key}`;
/** Drops every kept edit (on logout). */
export function clearDraftStashes() {
  try {
    for (const name of Object.keys(sessionStorage)) if (name.startsWith(STASH_PREFIX)) sessionStorage.removeItem(name);
  } catch {
    // storage unavailable: nothing was kept
  }
}
function writeStash(key, value) {
  try {
    sessionStorage.setItem(stashKey(key), JSON.stringify(value));
  } catch {
    // storage unavailable (private mode, quota): nothing more we can do
  }
}
function takeStash(key) {
  try {
    const raw = sessionStorage.getItem(stashKey(key));
    sessionStorage.removeItem(stashKey(key));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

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
  // The editor content differs from what the website shows: "放棄草稿，恢復成線上內容" is possible.
  const canDiscard = computed(() => data.value !== null && published.value !== null && canonical(data.value) !== canonical(published.value));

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
    restoreStash();
  }

  // Edits kept when the session expired: bring them back only onto the same revision they were based on.
  function restoreStash() {
    const stash = takeStash(key);
    // Kept by another admin on this tab: discard without a word, it is not this person's work.
    if (!stash || stash.userId == null || stash.userId !== getCurrentUserId()) return;
    if (stash.revision === revision.value) {
      data.value = stash.data;
      error.value = "登入已逾時，已帶回您尚未儲存的修改，請確認後再按「儲存草稿」。";
    } else {
      error.value = "登入逾時前尚未儲存的修改沒有帶回：這份內容在這段期間已被其他人儲存，請重新編輯。";
    }
  }

  async function save({ discard = false } = {}) {
    if (saving.value || !data.value) return false;
    saving.value = true;
    error.value = notice.value = "";
    serverErrors.value = {};
    const body = { revision: revision.value, data: data.value, ...(discard ? { discard: true } : {}) };
    const result = await api(`/drafts/${key}`, { method: "PUT", body });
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

  /** Throws away this module's unpublished changes (saved and unsaved): the draft becomes the website's content again. */
  async function discard() {
    if (!canDiscard.value || saving.value) return;
    if (!window.confirm("確定要放棄這個項目所有尚未發布的修改，恢復成網站上目前的內容嗎？只影響這個項目，其他項目的草稿不變。")) return;
    const previous = data.value;
    data.value = clone(published.value);
    if (!(await save({ discard: true }))) data.value = previous;
    else notice.value = "已恢復成網站上目前的內容";
  }

  let unregister = null;
  onMounted(() => {
    unregister = setUnsavedGuard(() => dirty.value);
    load();
  });
  onBeforeUnmount(() => {
    unregister?.();
    if (sessionExpired() && dirty.value) writeStash(key, { userId: getCurrentUserId(), revision: revision.value, data: data.value });
  });

  return { loading, loadError, data, published, canDiscard, discard, revision, updatedAt, updatedBy, saving, error, notice, conflict, serverErrors, dirty, load, save, reload };
}
