<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { History, RotateCcw, X } from 'lucide-vue-next';
import { diffStoryChapterText, type StoryLibraryBookSnapshot } from '@yan-zhi/shared';

const props = defineProps<{
  open: boolean;
  publications: StoryLibraryBookSnapshot[];
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'unpublish', publicationId: string): void;
  (event: 'retry', publicationId: string): void;
}>();

const selected = ref('');
const visible = computed(() => props.publications.filter((item) => item.publication.status !== 'unpublished'));
const selectedSnapshot = computed(() => props.publications.find((item) => item.publication.id === selected.value) || null);
const comparison = computed(() => {
  const target = selectedSnapshot.value;
  const latest = visible.value[0];
  if (!target || !latest || target.publication.id === latest.publication.id) return [];
  const before = target.chapters.map((chapter) => chapter.content).join('\n\n');
  const after = latest.chapters.map((chapter) => chapter.content).join('\n\n');
  return diffStoryChapterText(before, after);
});

watch(() => props.open, (open) => {
  if (!open) return;
  selected.value = props.publications[0]?.publication.id || '';
});

function statusLabel(status: string): string {
  if (status === 'unpublished') return '已下架';
  if (status === 'failed') return '发布失败';
  if (status === 'published') return '已发布';
  return status;
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="novel-sheet-mask" @click.self="emit('close')">
      <section class="novel-work-sheet" role="dialog" aria-modal="true" aria-labelledby="novel-publication-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">PUBLICATIONS</span>
            <h2 id="novel-publication-title">发布管理</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-sheet-body">
          <div v-if="!publications.length" class="novel-public-empty">
            <History :size="26" />
            <strong>还没有发布版本</strong>
            <span>发布后每次修订都会保留不可变快照。</span>
          </div>
          <div v-else class="novel-history-grid">
            <div class="novel-history-list">
              <button
                v-for="item in publications"
                :key="item.publication.id"
                type="button"
                :class="{ 'is-active': item.publication.id === selected }"
                @click="selected = item.publication.id"
              >
                <strong>第 {{ item.publication.revision }} 版 · {{ statusLabel(item.publication.status) }}</strong>
                <small>{{ item.publication.title }} · {{ item.chapters.length }} 章</small>
              </button>
            </div>
            <div class="novel-history-diff">
              <template v-if="selectedSnapshot">
                <p class="novel-review-source">
                  {{ selectedSnapshot.publication.visibility === 'public' ? '公开' : selectedSnapshot.publication.visibility === 'unlisted' ? '仅链接' : '私有' }}
                  · {{ selectedSnapshot.chapters.length }} 章
                  <span v-if="selectedSnapshot.publication.coverAssetId"> · 封面 {{ selectedSnapshot.publication.coverAssetId }}</span>
                </p>
                <dl v-if="comparison.length">
                  <div v-for="(segment, index) in comparison" :key="index" :class="`is-${segment.type}`">
                    <dt>{{ segment.type === 'added' ? '较新版本新增' : segment.type === 'removed' ? '较新版本移除' : '相同' }}</dt>
                    <dd>{{ segment.text }}</dd>
                  </div>
                </dl>
                <p v-else class="novel-review-source">与当前版本正文一致。</p>
                <div class="novel-publication-actions">
                  <button
                    type="button"
                    class="novel-button"
                    :disabled="selectedSnapshot.publication.status === 'unpublished'"
                    @click="emit('unpublish', selectedSnapshot.publication.id)"
                  >下架</button>
                  <button
                    type="button"
                    class="novel-button"
                    @click="emit('retry', selectedSnapshot.publication.id)"
                  >
                    <RotateCcw :size="15" /> 按当前正文重新发布
                  </button>
                </div>
              </template>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>
