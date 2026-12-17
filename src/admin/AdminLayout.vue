<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "./api.js";
import { findModule, MODULE_GROUPS } from "./modules.js";
import { DRAFTS_CHANGED_EVENT } from "./publish.js";
import ChangePasswordView from "./views/ChangePasswordView.vue";
import NavMenuView from "./views/NavMenuView.vue";
import ServicesView from "./views/ServicesView.vue";
import FaqsView from "./views/FaqsView.vue";
import TestimonialsView from "./views/TestimonialsView.vue";
import SiteSettingsView from "./views/SiteSettingsView.vue";
import PagesView from "./views/PagesView.vue";
import CustomPagesView from "./views/CustomPagesView.vue";
import SeoView from "./views/SeoView.vue";
import MediaView from "./views/MediaView.vue";
import PublishView from "./views/PublishView.vue";
import VersionsView from "./views/VersionsView.vue";
import AuditView from "./views/AuditView.vue";
import DashboardView from "./views/DashboardView.vue";
import SystemView from "./views/SystemView.vue";
import FormSettingsView from "./views/FormSettingsView.vue";
import InquiriesView from "./views/InquiriesView.vue";
import UsersView from "./views/UsersView.vue";

const props = defineProps({
  me: { type: Object, required: true },
  path: { type: String, required: true },
});
const emit = defineEmits(["logout", "unauthorized"]);

const menuOpen = ref(false);
const content = ref(null);
const mobile = window.matchMedia("(max-width: 800px)");
function closeDrawer() {
  menuOpen.value = false;
}
onMounted(() => mobile.addEventListener("change", closeDrawer));
onBeforeUnmount(() => mobile.removeEventListener("change", closeDrawer));

async function resetContent() {
  menuOpen.value = false;
  // Unlock the drawer background before moving focus. CSS controls motion.
  await nextTick();
  if (!content.value) return;
  content.value.scrollTo({ top: 0, left: 0, behavior: "auto" });
  const heading = content.value.querySelector("h1, h2");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

// Only reset after an accepted hash change has rendered the new view.
watch(() => props.path, resetContent, { flush: "post" });

function reselect(event) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (event.target.closest("a.active")) {
    event.preventDefault();
    resetContent();
  }
}

const groups = computed(() =>
  MODULE_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => props.me.permissions.includes(item.permission)),
  })).filter((group) => group.items.length > 0),
);

// "/" → dashboard, "/m/<key>" → module, "/account" → change password
const current = computed(() => {
  if (props.path === "/account" && props.me.user.role === "super_admin") return { key: "account", label: "變更密碼" };
  const key = props.path.startsWith("/m/") ? props.path.slice(3) : "dashboard";
  const mod = findModule(key);
  if (!mod) return { key: "missing", label: "找不到頁面" };
  if (!props.me.permissions.includes(mod.permission)) return { key: "forbidden", label: mod.label };
  return mod;
});

// Top bar badge (spec M16 未發布提示): how many draft modules differ from the live version.
const canPublish = computed(() => props.me.permissions.includes("publish"));
const unpublished = ref(0);
const unpublishedTitle = ref("");
async function refreshUnpublished() {
  if (!canPublish.value) return;
  const result = await api("/diff");
  if (result.status === 401) return emit("unauthorized");
  if (!result.ok) return;
  unpublished.value = result.data.changedCount;
  unpublishedTitle.value = result.data.modules.map((mod) => mod.moduleLabel).join("、");
}
watch(() => props.path, refreshUnpublished);

// Sidebar badge (spec M15 提醒): number of 新詢問.
const canViewInquiries = computed(() => props.me.permissions.includes("inquiries.view"));
const unhandled = ref(0);
async function refreshUnhandled() {
  if (!canViewInquiries.value) return;
  const result = await api("/inquiries/unread");
  if (result.ok) unhandled.value = result.data.unhandled;
}
watch(() => props.path, refreshUnhandled);
const INQUIRIES_CHANGED_EVENT = "admin:inquiries-changed";

onMounted(() => {
  refreshUnpublished();
  refreshUnhandled();
  window.addEventListener(DRAFTS_CHANGED_EVENT, refreshUnpublished);
  window.addEventListener(INQUIRIES_CHANGED_EVENT, refreshUnhandled);
});
onBeforeUnmount(() => {
  window.removeEventListener(DRAFTS_CHANGED_EVENT, refreshUnpublished);
  window.removeEventListener(INQUIRIES_CHANGED_EVENT, refreshUnhandled);
});

const hrefFor = (key) => (key === "dashboard" ? "#/" : `#/m/${key}`);
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <button class="menu-toggle" type="button" :aria-expanded="menuOpen" aria-controls="admin-sidebar" @click="menuOpen = !menuOpen">
        <span aria-hidden="true">☰</span><span class="sr-only">選單</span>
      </button>
      <a class="topbar-brand" href="#/">靜初苑<small>網站後台</small></a>
      <a v-if="canPublish && unpublished > 0" class="unpublished-badge" href="#/m/publish" :title="unpublishedTitle">
        有 {{ unpublished }} 個模組尚未發布
      </a>
      <div class="topbar-user">
        <span class="user-name">{{ props.me.user.name || props.me.user.email }}</span>
        <span class="role-tag">{{ props.me.user.roleLabel }}</span>
      </div>
    </header>

    <nav @click="reselect" id="admin-sidebar" class="sidebar" :class="{ open: menuOpen }" aria-label="後台選單">
      <div v-for="group in groups" :key="group.label" class="nav-group">
        <p class="nav-group-label">{{ group.label }}</p>
        <a v-for="item in group.items" :key="item.key" :href="hrefFor(item.key)" :class="{ active: current.key === item.key }">
          {{ item.label }}
          <span v-if="item.key === 'inquiries' && unhandled > 0" class="nav-badge" :aria-label="`${unhandled} 筆新詢問`">{{ unhandled }}</span>
        </a>
      </div>
      <div class="nav-group">
        <p class="nav-group-label">我的帳號</p>
        <a v-if="props.me.user.role === 'super_admin'" href="#/account" :class="{ active: current.key === 'account' }">變更密碼</a>
        <button type="button" class="nav-button" @click="emit('logout')">登出</button>
      </div>
      <a class="nav-site-link" href="/" target="_blank" rel="noopener">查看網站</a>
    </nav>
    <div v-if="menuOpen" class="backdrop" @click="menuOpen = false"></div>

    <main ref="content" class="content" :inert="menuOpen">
      <ChangePasswordView v-if="current.key === 'account'" @unauthorized="emit('unauthorized')" />
      <SiteSettingsView v-else-if="current.key === 'site'" @unauthorized="emit('unauthorized')" />
      <NavMenuView v-else-if="current.key === 'nav'" @unauthorized="emit('unauthorized')" />
      <PagesView v-else-if="current.key === 'pages'" @unauthorized="emit('unauthorized')" />
      <CustomPagesView v-else-if="current.key === 'custom-pages'" @unauthorized="emit('unauthorized')" />
      <SeoView v-else-if="current.key === 'seo'" @unauthorized="emit('unauthorized')" />
      <ServicesView v-else-if="current.key === 'services'" @unauthorized="emit('unauthorized')" />
      <FaqsView v-else-if="current.key === 'faqs'" @unauthorized="emit('unauthorized')" />
      <TestimonialsView v-else-if="current.key === 'testimonials'" @unauthorized="emit('unauthorized')" />
      <MediaView
        v-else-if="current.key === 'media'"
        :can-edit="props.me.permissions.includes('media.edit')"
        @unauthorized="emit('unauthorized')"
      />
      <PublishView v-else-if="current.key === 'publish'" :is-super-admin="props.me.user.role === 'super_admin'" @unauthorized="emit('unauthorized')" />
      <VersionsView v-else-if="current.key === 'versions'" :can-edit-form-text="props.me.permissions.includes('form_settings.manage')" @unauthorized="emit('unauthorized')" />
      <AuditView v-else-if="current.key === 'audit'" @unauthorized="emit('unauthorized')" />
      <UsersView v-else-if="current.key === 'users'" @unauthorized="emit('unauthorized')" />
      <SystemView v-else-if="current.key === 'system'" @unauthorized="emit('unauthorized')" />
      <FormSettingsView v-else-if="current.key === 'form-settings'" @unauthorized="emit('unauthorized')" />
      <InquiriesView v-else-if="current.key === 'inquiries'" :me="props.me" @unauthorized="emit('unauthorized')" />
      <DashboardView v-else-if="current.key === 'dashboard'" :me="props.me" @unauthorized="emit('unauthorized')" />
      <section v-else class="panel">
        <h1>{{ current.label }}</h1>
        <p v-if="current.key === 'forbidden'">您的帳號沒有使用這個功能的權限。</p>
        <p v-else-if="current.key === 'missing'">這個頁面不存在，請從左側選單選擇功能。</p>
        <p v-else class="muted">這個功能還在準備中，完成後會出現在這裡。</p>
      </section>
    </main>
  </div>
</template>

<style>
.shell {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  height: 100vh;
  height: 100dvh;
  overflow: clip;
}
.sidebar, .content {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.content { overflow-anchor: none; }
@media (prefers-reduced-motion: no-preference) {
  .content { scroll-behavior: smooth; }
}
.topbar {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--a-line);
  background: var(--a-surface);
}
.topbar-brand { display: flex; align-items: baseline; gap: 10px; color: var(--a-gold); font-size: 20px; letter-spacing: 0.16em; text-decoration: none; }
.topbar-brand small { color: var(--a-muted); font-size: 12px; letter-spacing: 0.12em; }
.unpublished-badge { flex: none; margin-left: auto; padding: 4px 10px; border: 1px solid var(--a-gold); border-radius: 999px; background: rgba(189, 146, 82, 0.1); color: var(--a-gold-dark); font-size: 13px; text-decoration: none; white-space: nowrap; }
.unpublished-badge:hover { background: rgba(189, 146, 82, 0.2); }
.unpublished-badge + .topbar-user { margin-left: 0; }
.topbar-user { display: flex; align-items: center; gap: 8px; margin-left: auto; font-size: 14px; min-width: 0; }
.user-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.role-tag { flex: none; padding: 2px 8px; border: 1px solid var(--a-sage); border-radius: 999px; color: var(--a-sage-dark); font-size: 12px; }
.menu-toggle { display: none; min-width: 44px; min-height: 44px; border: 1px solid var(--a-line); border-radius: 3px; background: #fff; font-size: 18px; cursor: pointer; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.sidebar { padding: 16px 12px 32px; border-right: 1px solid var(--a-line); background: var(--a-soft); }
.nav-group { margin-bottom: 18px; }
.nav-group-label { margin: 0 0 6px 10px; color: var(--a-muted); font-size: 12px; letter-spacing: 0.12em; }
.sidebar a, .nav-button {
  display: block;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 3px;
  background: none;
  color: var(--a-text);
  font: inherit;
  font-size: 15px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.sidebar a:hover, .nav-button:hover { background: rgba(189, 146, 82, 0.12); color: var(--a-gold-dark); }
.sidebar a.active { background: var(--a-surface); color: var(--a-gold-dark); box-shadow: inset 3px 0 0 var(--a-gold); }
.nav-badge { float: right; min-width: 22px; padding: 0 7px; border-radius: 999px; background: var(--a-gold); color: #fff; font-size: 12px; line-height: 20px; text-align: center; }
.nav-site-link { color: var(--a-sage-dark) !important; font-size: 14px !important; }
.content { padding: 28px clamp(16px, 4vw, 40px); min-width: 0; }
.content .auth-card { width: min(520px, 100%); }
.panel { max-width: 760px; padding: 28px; border: 1px solid var(--a-line); border-radius: 4px; background: var(--a-surface); }
.panel h1 { margin: 0 0 12px; color: var(--a-gold-dark); font-size: 24px; font-weight: 500; }
.muted { color: var(--a-muted); }
.backdrop { display: none; }

/* Draft editor screens (shared by every content module view) */
.panel.editor { max-width: 860px; }
.editor-form { display: grid; gap: 20px; margin-top: 16px; }
.editor-form fieldset { display: grid; gap: 14px; margin: 0; padding: 18px; border: 1px solid var(--a-line); border-radius: 4px; min-width: 0; }
.editor-form legend { padding: 0 6px; color: var(--a-gold-dark); font-size: 16px; }
.field-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: start; }
.field-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 12px; }
.toggle { display: flex; align-items: center; gap: 8px; min-height: 44px; margin-top: 26px; font-size: 14px; white-space: nowrap; }
.toggle input { width: 18px; height: 18px; }
.link-preview { margin: -6px 0 0; color: var(--a-muted); font-size: 13px; word-break: break-all; }
.add-btn { justify-self: start; }
@media (max-width: 600px) {
  .editor-form fieldset { padding: 14px 12px; }
  .field-row, .field-pair { grid-template-columns: 1fr; }
  .toggle { margin-top: -6px; }
}

@media (max-width: 800px) {
  .shell { grid-template-columns: 1fr; }
  .menu-toggle { display: inline-flex; align-items: center; justify-content: center; }
  .topbar { position: sticky; top: 0; z-index: 30; padding: 10px 16px; }
  .topbar-brand small, .user-name { display: none; }
  .unpublished-badge { flex: 0 1 auto; font-size: 12px; white-space: normal; text-align: center; }
  .sidebar {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 40;
    width: min(280px, 82vw);
    visibility: hidden;
    transform: translateX(-100%);
    transition: transform 0.2s ease, visibility 0s 0.2s;
  }
  .sidebar.open { transform: none; visibility: visible; transition-delay: 0s; }
  .content[inert] { overflow: hidden; }
  @media (prefers-reduced-motion: reduce) {
    .sidebar { transition: none; }
  }
  .backdrop { display: block; position: fixed; inset: 0; z-index: 35; background: rgba(48, 43, 37, 0.35); }
  .content { padding: 20px 16px; }
  .panel { padding: 20px; }
}
</style>
