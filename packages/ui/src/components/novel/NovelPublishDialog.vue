<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { CheckCircle2, LoaderCircle, Send, ShieldCheck, X } from 'lucide-vue-next';
import type {
  PublishStoryProjectInput,
  StoryLibraryVisibility,
  StoryProject,
  StoryRightsBasis,
} from '@yan-zhi/shared';

type PublishForm = Omit<PublishStoryProjectInput, 'expectedRevision'>;

const props = defineProps<{
  open: boolean;
  project: StoryProject;
  publishing?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'publish', input: PublishForm): void;
}>();

const form = reactive({
  title: '',
  synopsis: '',
  author: '本机作者',
  tags: '',
  visibility: 'private' as StoryLibraryVisibility,
  basis: 'original' as StoryRightsBasis,
  note: '',
  confirmed: false,
  allowDerivativeAdaptation: false,
  coverAssetId: '',
});
const titleInput = ref<HTMLInputElement | null>(null);

const hasAdaptedSource = computed(() => props.project.sources.some((source) => (
  source.usageMode !== 'reference-only' && source.importedChapterIds.length > 0
)));
const canSubmit = computed(() => (
  !!form.title.trim()
  && !!form.synopsis.trim()
  && form.confirmed
  && !props.publishing
));

function resetForm(): void {
  const publication = props.project.publication;
  form.title = publication?.title || props.project.title;
  form.synopsis = publication?.synopsis || props.project.brief.logline || '';
  form.author = publication?.author || '本机作者';
  form.tags = (publication?.tags || [props.project.brief.genre]).filter(Boolean).join(' ');
  form.visibility = publication?.visibility || 'private';
  form.basis = hasAdaptedSource.value ? 'public-domain' : 'original';
  form.note = publication?.rightsDeclaration.note || '';
  form.confirmed = false;
  form.allowDerivativeAdaptation = publication?.allowDerivativeAdaptation || false;
  form.coverAssetId = publication?.coverAssetId || '';
}

function close(): void {
  if (props.publishing) return;
  emit('close');
}

function submit(): void {
  if (!canSubmit.value) return;
  emit('publish', {
    title: form.title.trim(),
    synopsis: form.synopsis.trim(),
    author: form.author.trim() || '本机作者',
    tags: form.tags.split(/[\s,，]+/u).map((tag) => tag.trim()).filter(Boolean).slice(0, 20),
    visibility: form.visibility,
    rightsDeclaration: {
      confirmedByUser: form.confirmed,
      basis: form.basis,
      ...(form.note.trim() ? { note: form.note.trim() } : {}),
    },
    allowDerivativeAdaptation: form.allowDerivativeAdaptation,
    ...(form.coverAssetId.trim() ? { coverAssetId: form.coverAssetId.trim() } : {}),
  });
}

watch(() => props.open, async (open) => {
  if (!open) return;
  resetForm();
  await nextTick();
  titleInput.value?.focus();
}, { immediate: true });
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="novel-publish-mask"
      @click.self="close"
      @keydown.esc="close"
    >
      <section
        class="novel-publish-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="novel-publish-title"
      >
        <header class="novel-publish-head">
          <div>
            <span class="novel-eyebrow">PUBLISH TO LIBRARY</span>
            <h2 id="novel-publish-title">发布到图书馆</h2>
            <p>每次发布都会生成不可变版本，后续修改不会覆盖历史修订。</p>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" :disabled="publishing" @click="close">
            <X :size="16" />
          </button>
        </header>

        <div class="novel-publish-body">
          <label class="novel-field">
            <span>书名</span>
            <input ref="titleInput" v-model="form.title" maxlength="240" placeholder="图书馆展示书名">
          </label>
          <label class="novel-field">
            <span>简介</span>
            <textarea v-model="form.synopsis" rows="4" maxlength="4000" placeholder="让读者知道故事的核心冲突与阅读钩子"></textarea>
          </label>
          <div class="novel-form-grid">
            <label class="novel-field">
              <span>作者署名</span>
              <input v-model="form.author" maxlength="160" placeholder="作者名">
            </label>
            <label class="novel-field">
              <span>标签</span>
              <input v-model="form.tags" maxlength="240" placeholder="悬疑 都市 成长">
            </label>
          </div>
          <label class="novel-field">
            <span>封面资源 ID（选填，来自应用素材库）</span>
            <input v-model="form.coverAssetId" maxlength="160" placeholder="cover-asset-id">
          </label>

          <fieldset class="novel-publish-fieldset">
            <legend>可见范围</legend>
            <div class="novel-choice-grid">
              <label :class="{ 'is-active': form.visibility === 'private' }">
                <input v-model="form.visibility" type="radio" value="private">
                <strong>私有</strong>
                <span>只出现在自己的书架</span>
              </label>
              <label :class="{ 'is-active': form.visibility === 'unlisted' }">
                <input v-model="form.visibility" type="radio" value="unlisted">
                <strong>仅链接</strong>
                <span>不出现在公开目录</span>
              </label>
              <label :class="{ 'is-active': form.visibility === 'public' }">
                <input v-model="form.visibility" type="radio" value="public">
                <strong>公开</strong>
                <span>进入公开图书馆目录</span>
              </label>
            </div>
          </fieldset>

          <fieldset class="novel-publish-fieldset">
            <legend>权利声明</legend>
            <div class="novel-rights-choices">
              <label :class="{ 'is-active': form.basis === 'original' }">
                <input v-model="form.basis" type="radio" value="original" :disabled="hasAdaptedSource">
                <span><strong>原创作品</strong><small>{{ hasAdaptedSource ? '项目包含导入正文，不能声明为纯原创' : '故事、人物与正文由本人创作' }}</small></span>
              </label>
              <label :class="{ 'is-active': form.basis === 'public-domain' }">
                <input v-model="form.basis" type="radio" value="public-domain">
                <span><strong>公版改编</strong><small>已核对原作与当前版本为公版</small></span>
              </label>
              <label :class="{ 'is-active': form.basis === 'authorized-adaptation' }">
                <input v-model="form.basis" type="radio" value="authorized-adaptation">
                <span><strong>授权改编</strong><small>已取得改编与发布所需授权</small></span>
              </label>
            </div>
            <label class="novel-field">
              <span>授权备注（选填）</span>
              <input v-model="form.note" maxlength="2000" placeholder="授权编号、合同范围或公版版本说明">
            </label>
          </fieldset>

          <label class="novel-check-field">
            <input v-model="form.confirmed" type="checkbox">
            <ShieldCheck :size="17" />
            <span>我确认作品及来源声明真实，并同意按当前可见范围发布这一修订。</span>
          </label>

          <label class="novel-check-field">
            <input v-model="form.allowDerivativeAdaptation" type="checkbox">
            <CheckCircle2 :size="17" />
            <span>允许读者在言智内基于这本图书馆作品发起衍生改编。</span>
          </label>

          <div class="novel-publish-summary">
            <span>发布版本</span>
            <strong>第 {{ (project.publication?.revision || 0) + 1 }} 版</strong>
            <small>{{ project.chapters.length }} 章 · 来源 {{ project.sources.length }} 条</small>
          </div>
          <div v-if="error" class="novel-inline-error" role="alert">{{ error }}</div>
        </div>

        <footer class="novel-publish-foot">
          <button type="button" class="novel-button" :disabled="publishing" @click="close">取消</button>
          <button type="button" class="novel-button novel-button-primary" :disabled="!canSubmit" @click="submit">
            <LoaderCircle v-if="publishing" :size="15" class="is-spinning" />
            <Send v-else :size="15" />
            {{ publishing ? '正在生成发布版本…' : '发布当前版本' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
