<script setup>
// M05 全站設定 — edits the `site` draft module.
import { computed } from "vue";
import { z } from "zod";
import { formatCopyright, instagramUrl, lineAppUrl, lineWebUrl, siteSchema } from "../../lib/content/schema.js";
import CountedField from "../components/CountedField.vue";
import ImageSrcField from "../components/ImageSrcField.vue";
import DraftSaveBar from "../components/DraftSaveBar.vue";
import SortableList from "../components/SortableList.vue";
import { issuesToErrors, useDraft } from "../useDraft.js";

const emit = defineEmits(["unauthorized"]);
const draft = useDraft("site", { onUnauthorized: () => emit("unauthorized") });
const { data } = draft;

const moduleSchema = z.object({ site: siteSchema });
const clientErrors = computed(() => {
  if (!data.value) return {};
  const result = moduleSchema.safeParse(data.value);
  return result.success ? {} : issuesToErrors(result.error.issues);
});
const errors = computed(() => ({ ...clientErrors.value, ...draft.serverErrors.value }));
const err = (path) => errors.value[`site.${path}`] || "";
const invalid = computed(() => Object.keys(clientErrors.value).length > 0);

const site = computed(() => data.value?.site);
const lineIdValid = computed(() => site.value && !err("lineId") && site.value.lineId);
const instagramValid = computed(() => site.value && !err("instagram") && site.value.instagram);

function addSocialLink() {
  site.value.socialLinks.push({ id: `link-${Date.now().toString(36)}`, name: "", url: "https://" });
}
</script>

<template>
  <section class="panel editor">
    <h1>全站設定</h1>
    <p class="muted">修改後按「儲存草稿」；要等「發布」後才會出現在網站上。</p>

    <p v-if="draft.loading.value" class="muted">載入中…</p>
    <p v-else-if="draft.loadError.value" class="alert" role="alert">
      {{ draft.loadError.value }}
      <button type="button" class="link-button" @click="draft.load()">再試一次</button>
    </p>

    <form v-else-if="site" class="editor-form" novalidate @submit.prevent="draft.save()">
      <fieldset>
        <legend>品牌</legend>
        <CountedField v-model="site.brandName" label="品牌中文名" :max="20" required :error="err('brandName')" />
        <CountedField v-model="site.brandNameEn" label="品牌英文名" :max="40" :error="err('brandNameEn')" />
        <CountedField v-model="site.alternateName" label="其他名稱" :max="40" hint="給搜尋引擎辨識用，例如英文簡稱" :error="err('alternateName')" />
        <CountedField v-model="site.siteUrl" label="網站網址" type="url" inputmode="url" required hint="須以 https:// 開頭" :error="err('siteUrl')" />
        <CountedField v-model="site.areaServed" label="服務地區" :max="40" :error="err('areaServed')" />
      </fieldset>

      <fieldset>
        <legend>頁尾</legend>
        <CountedField v-model="site.footerTagline" label="頁尾標語" :max="60" :error="err('footerTagline')" />
        <CountedField
          v-model="site.copyright"
          label="版權文字"
          :max="60"
          :hint="`{year} 會自動換成今年。預覽：${formatCopyright(site.copyright)}`"
          :error="err('copyright')"
        />
      </fieldset>

      <fieldset>
        <legend>聯絡方式</legend>
        <div class="field-row">
          <CountedField v-model="site.email.value" label="Email" type="email" inputmode="email" required :error="err('email.value')" />
          <label class="toggle"><input v-model="site.email.show" type="checkbox" />在網站上顯示</label>
        </div>
        <div class="field-row">
          <CountedField v-model="site.phone.value" label="電話" type="tel" inputmode="tel" :error="err('phone.value') && '電話只能包含數字、空白與 + - ( )，最多 20 字'" />
          <label class="toggle"><input v-model="site.phone.show" type="checkbox" />在網站上顯示</label>
        </div>
        <p class="hint">關閉「在網站上顯示」時，聯絡頁不顯示，也不會寫進網頁原始碼給搜尋引擎。</p>
        <CountedField
          v-model="site.lineId"
          label="LINE 官方帳號 ID"
          required
          placeholder="@eoo4230y"
          :error="err('lineId') && 'ID 格式不正確，例如 @eoo4230y'"
        />
        <p v-if="lineIdValid" class="link-preview">
          網頁版：<a :href="lineWebUrl(site.lineId)" target="_blank" rel="noopener">{{ lineWebUrl(site.lineId) }}</a><br />
          App 版：<code>{{ lineAppUrl(site.lineId) }}</code>
        </p>
        <CountedField
          v-model="site.instagram"
          label="Instagram 帳號"
          required
          placeholder="jing_chu_yuan"
          hint="只填帳號名稱，不用加 @ 或網址"
          :error="err('instagram') && '帳號只能包含英數、底線與點，最多 30 字'"
        />
        <p v-if="instagramValid" class="link-preview">
          連結：<a :href="instagramUrl(site.instagram)" target="_blank" rel="noopener">{{ instagramUrl(site.instagram) }}</a>
        </p>
      </fieldset>

      <fieldset>
        <legend>其他社群連結</legend>
        <p class="hint">顯示在頁尾選單後面（以名稱為連結文字），也會提供給搜尋引擎。</p>
        <SortableList v-model="site.socialLinks" remove-confirm="確定要移除這個連結嗎？" empty-text="尚未加入其他社群連結">
          <template #default="{ item, index }">
            <div class="field-pair">
              <CountedField v-model="item.name" label="名稱" :max="20" required :error="err(`socialLinks.${index}.name`)" />
              <CountedField v-model="item.url" label="網址" type="url" inputmode="url" required :error="err(`socialLinks.${index}.url`) && '網址須以 https:// 開頭'" />
            </div>
          </template>
        </SortableList>
        <button type="button" class="btn secondary add-btn" @click="addSocialLink">＋ 新增連結</button>
      </fieldset>

      <fieldset>
        <legend>預設 SEO</legend>
        <p class="hint">頁面沒有自訂時使用。</p>
        <CountedField v-model="site.defaultSeo.description" label="預設描述" :max="300" multiline :error="err('defaultSeo.description')" />
        <ImageSrcField
          v-model="site.defaultSeo.image"
          label="預設分享圖"
          required
          :error="err('defaultSeo.image')"
          @picked="(item) => !site.defaultSeo.imageAlt.trim() && (site.defaultSeo.imageAlt = item.alt)"
        />
        <CountedField v-model="site.defaultSeo.imageAlt" label="分享圖說明文字" :max="120" :error="err('defaultSeo.imageAlt')" />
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
  </section>
</template>
