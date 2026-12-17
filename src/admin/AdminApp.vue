<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "./api.js";
import AdminLayout from "./AdminLayout.vue";
import ChangePasswordView from "./views/ChangePasswordView.vue";
import ForgotView from "./views/ForgotView.vue";
import LoginView from "./views/LoginView.vue";
import ResetView from "./views/ResetView.vue";
import { clearSessionExpired, confirmLeave, hasUnsavedChanges, markSessionExpired, setCurrentUserId } from "./unsaved.js";
import { clearDraftStashes } from "./useDraft.js";

const props = defineProps({ turnstileSiteKey: { type: String, default: "" } });

const PUBLIC_ROUTES = new Set(["/rescue", "/login", "/forgot", "/reset"]);

const parseHash = () => {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  return { path: path || "/", query: new URLSearchParams(query) };
};

const route = ref(parseHash());
const me = ref(null); // { user, permissions }
const loading = ref(true);

const navigate = (path) => {
  if (window.location.hash !== `#${path}`) window.location.hash = path;
  else route.value = parseHash();
};

async function loadMe() {
  const result = await api("/me");
  me.value = result.ok ? { user: result.data.user, permissions: result.data.permissions } : null;
  // Not cleared on failure: a 401 here still belongs to the admin whose edits are being kept.
  if (me.value) setCurrentUserId(me.value.user.id);
}

let currentHash = window.location.hash;

function onHashChange() {
  if (window.location.hash === currentHash) return;
  if (!confirmLeave()) {
    // Stay on the editor: put the previous address back without another hashchange.
    history.replaceState(null, "", currentHash || window.location.pathname);
    return;
  }
  currentHash = window.location.hash;
  route.value = parseHash();
}

function onBeforeUnload(event) {
  if (!hasUnsavedChanges()) return;
  event.preventDefault();
  event.returnValue = "";
}

onMounted(async () => {
  window.addEventListener("hashchange", onHashChange);
  window.addEventListener("beforeunload", onBeforeUnload);
  if (!PUBLIC_ROUTES.has(route.value.path)) await loadMe();
  loading.value = false;
});
onBeforeUnmount(() => {
  window.removeEventListener("hashchange", onHashChange);
  window.removeEventListener("beforeunload", onBeforeUnload);
});

const view = computed(() => {
  const { path } = route.value;
  if (path === "/forgot") return "forgot";
  if (path === "/reset") return "reset";
  if (!me.value) return "login";
  if (me.value.user.mustChangePassword) return "forced-change";
  if (path === "/login" || path === "/rescue") return "redirect-home";
  return "app";
});

// Screen to return to after signing in again when the session expired (unsaved edits are brought back there).
let returnTo = "";

async function onLoggedIn() {
  await loadMe();
  clearSessionExpired();
  const target = returnTo || "/";
  returnTo = "";
  navigate(target);
}

async function onPasswordChanged() {
  await loadMe();
  navigate("/");
}

async function logout() {
  if (!confirmLeave()) return;
  await api("/auth/logout", { method: "POST" });
  clearDraftStashes();
  me.value = null;
  navigate("/login");
}

async function onUnauthorized() {
  if (me.value && !PUBLIC_ROUTES.has(route.value.path)) {
    returnTo = route.value.path;
    markSessionExpired();
  }
  me.value = null;
  navigate("/login");
}
</script>

<template>
  <div class="admin-root">
    <p v-if="loading" class="admin-loading">載入中…</p>
    <template v-else>
      <LoginView :key="route.path" :rescue="route.path === '/rescue'" v-if="view === 'login'" :turnstile-site-key="props.turnstileSiteKey" @logged-in="onLoggedIn" />
      <ForgotView v-else-if="view === 'forgot'" :turnstile-site-key="props.turnstileSiteKey" />
      <ResetView v-else-if="view === 'reset'" :token="route.query.get('token') || ''" />
      <div v-else-if="view === 'forced-change'" class="auth-page">
        <ChangePasswordView forced @changed="onPasswordChanged" @unauthorized="onUnauthorized" />
        <p class="auth-footer"><button type="button" class="link-button" @click="logout">登出</button></p>
      </div>
      <AdminLayout
        v-else
        :me="me"
        :path="view === 'redirect-home' ? '/' : route.path"
        @logout="logout"
        @unauthorized="onUnauthorized"
      />
    </template>
  </div>
</template>

<style>
.admin-loading { padding: 48px; text-align: center; color: var(--a-muted); }
.auth-page { display: grid; min-height: 100vh; place-content: center; gap: 12px; padding: 24px 16px; }
.auth-card {
  width: min(420px, calc(100vw - 32px));
  padding: 32px 28px;
  border: 1px solid var(--a-line);
  border-radius: 4px;
  background: var(--a-surface);
}
.auth-brand { margin: 0 0 4px; color: var(--a-gold); font-size: 26px; letter-spacing: 0.2em; text-align: center; }
.auth-sub { margin: 0 0 24px; color: var(--a-muted); font-size: 13px; letter-spacing: 0.2em; text-align: center; }
.auth-card h2 { margin: 0 0 16px; color: var(--a-gold-dark); font-size: 20px; font-weight: 500; }
.auth-footer { margin: 0; text-align: center; font-size: 14px; }
.form { display: grid; gap: 14px; }
.form label { display: grid; gap: 6px; font-size: 14px; }
.form .check { display: flex; align-items: center; gap: 8px; }
.form input[type="email"], .form input[type="password"], .form input[type="text"] {
  width: 100%;
  padding: 11px 12px;
  border: 1px solid var(--a-line);
  border-radius: 3px;
  background: #fff;
  color: var(--a-text);
  font: inherit;
}
.form input:focus { outline: 2px solid rgba(189, 146, 82, 0.35); border-color: var(--a-gold); }
.hint { margin: 0; color: var(--a-muted); font-size: 13px; }
.btn {
  min-height: 44px;
  padding: 10px 18px;
  border: 1px solid var(--a-gold);
  border-radius: 3px;
  background: var(--a-gold);
  color: #fff;
  font: inherit;
  letter-spacing: 0.08em;
  cursor: pointer;
}
.btn:hover { background: var(--a-gold-dark); border-color: var(--a-gold-dark); }
.btn:disabled { opacity: 0.6; cursor: wait; }
.btn.secondary { background: transparent; color: var(--a-gold-dark); }
.link-button { padding: 0; border: 0; background: none; color: var(--a-gold-dark); font: inherit; text-decoration: underline; cursor: pointer; }
.alert { margin: 0; padding: 10px 12px; border: 1px solid rgba(150, 67, 54, 0.35); background: #fbf1ee; color: var(--a-danger); font-size: 14px; }
.notice { margin: 0; padding: 10px 12px; border: 1px solid rgba(88, 103, 79, 0.35); background: #f1f4ee; color: var(--a-sage-dark); font-size: 14px; }
a { color: var(--a-gold-dark); }
</style>
