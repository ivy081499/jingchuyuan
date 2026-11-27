// "Unsaved changes" guard. The active editor registers a function telling whether it
// has unsaved edits; navigation (hash change, logout, closing the tab) asks first.
let guard = null;

/** Registers the guard; returns an unregister function. */
export function setUnsavedGuard(fn) {
  guard = fn;
  return () => {
    if (guard === fn) guard = null;
  };
}

export const hasUnsavedChanges = () => Boolean(guard?.());

export const confirmLeave = () => !hasUnsavedChanges() || window.confirm("有尚未儲存的修改，確定要離開嗎？離開後這些修改會遺失。");

// Session expiry (401): the app marks it before showing the login screen, so an editor being closed by it
// keeps its unsaved edits (see useDraft) instead of losing them. Cleared on the next login.
let expired = false;
export const markSessionExpired = () => (expired = true);
export const clearSessionExpired = () => (expired = false);
export const sessionExpired = () => expired;

// The signed-in admin (set by the app from /me). Unsaved edits kept on session expiry carry this id and are only
// brought back to the same person, so another admin signing in on the same tab never gets them.
let currentUserId = null;
export const setCurrentUserId = (id) => (currentUserId = id ?? null);
export const getCurrentUserId = () => currentUserId;
