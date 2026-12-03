<template>
  <teleport to="body">
    <div class="dop-mask" @click.self="emit('close')">
      <section class="dop-dialog" role="dialog" aria-modal="true" aria-labelledby="dop-title">
        <header class="dop-head">
          <div>
            <span>AI 导演产物</span>
            <h2 id="dop-title">从导演作品库导入素材</h2>
          </div>
          <button type="button" aria-label="关闭" @click="emit('close')"><X :size="15" /></button>
        </header>
        <p class="dop-hint">
          勾选要登记到当前剪辑工程素材库的产物：成片、镜头视频/图片、3D 演播帧与预演视频。
          登记为引用式素材，源文件删除后会变成离线素材。
        </p>
        <div v-if="candidates.length" class="dop-toolbar">
          <label class="dop-checkall">
            <input
              type="checkbox"
              :checked="allChecked"
              @change="toggleAll(($event.target as HTMLInputElement).checked)"
            />
            全选
          </label>
          <span>共 {{ candidates.length }} 个产物 · 已选 {{ selectedIds.size }}</span>
        </div>
        <div class="dop-list">
          <label v-for="item in candidates" :key="item.id" class="dop-item">
            <input v-model="checked[item.id]" type="checkbox" />
            <span class="dop-tag" :class="`is-${item.kind}`">{{ kindLabel(item.kind) }}</span>
            <span class="dop-main">
              <strong>{{ item.group }}</strong>
              <small>{{ item.fileLabel }}</small>
            </span>
          </label>
          <div v-if="loading" class="dop-empty">正在读取导演作品库…</div>
          <div v-else-if="!candidates.length" class="dop-empty">
            <strong>还没有导演产物</strong>
            <span>先在 AI 导演制片台生成镜头视频或演播帧，再回到这里导入。</span>
          </div>
        </div>
        <footer class="dop-foot">
          <button type="button" class="dop-btn" @click="emit('close')">取消</button>
          <button
            type="button"
            class="dop-btn is-primary"
            :disabled="!selectedIds.size"
            @click="confirm"
          >
            导入所选（{{ selectedIds.size }}）
          </button>
        </footer>
      </section>
    </div>
  </teleport>
</template>

<script lang="ts">
/** 供父组件（ClipWorkbench）导入的类型。 */
export interface DramaImportCandidate {
  id: string;
  path: string;
  url?: string;
  kind: 'final' | 'video' | 'image' | 'audio' | 'still' | 'previs';
  group: string;
  fileLabel: string;
  createdAt: number;
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { api } from '../../api/client';
import type { DramaProject } from '@yan-zhi/shared';

/**
 * AI 导演产物选择弹层（ClipWorkbench「导演产物」入口）。
 *
 * ★ 为什么必须有（2026-12 用户反馈）：导演产物（成片/镜头视频/演播帧）一直有
 *   绝对路径落盘，但 UI 上没有任何"加入剪辑素材库"的入口，用户得自己记住
 *   渲染文件在磁盘哪里再用「导入素材」去选 —— 这条路根本走不通。
 *   这里把 clip-mode 的 drama-projects 数据（outputs + renderReferences）
 *   平铺成勾选列表，选中后交给 ClipWorkbench 走现成的 registerByPaths 登记。
 */

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'confirm', items: DramaImportCandidate[]): void;
}>();

const loading = ref(true);
const projects = ref<DramaProject[]>([]);
const candidates = ref<DramaImportCandidate[]>([]);
const checked = reactive<Record<string, boolean>>({});

const selectedIds = computed(() => new Set(candidates.value.filter((item) => checked[item.id]).map((item) => item.id)));
const allChecked = computed(() => candidates.value.length > 0 && candidates.value.every((item) => checked[item.id]));

function kindLabel(kind: DramaImportCandidate['kind']): string {
  if (kind === 'final') return '成片';
  if (kind === 'video') return '视频';
  if (kind === 'image') return '图片';
  if (kind === 'audio') return '音频';
  if (kind === 'still') return '演播帧';
  return '预演';
}

function toggleAll(value: boolean): void {
  for (const item of candidates.value) checked[item.id] = value;
}

function confirm(): void {
  emit('confirm', candidates.value.filter((item) => checked[item.id]));
}

function collect(): void {
  const list: DramaImportCandidate[] = [];
  for (const project of projects.value) {
    for (const episode of project.episodes || []) {
      for (const shot of episode.shots || []) {
        for (const output of shot.outputs || []) {
          if (!output.file || output.kind === 'subtitle') continue;
          list.push({
            id: `${project.id}:${episode.id}:${shot.id}:out:${output.id}`,
            path: output.file,
            url: output.url,
            kind: output.kind === 'final' || output.kind === 'video' || output.kind === 'image' || output.kind === 'audio'
              ? output.kind
              : 'video',
            group: `《${project.title || '未命名作品'}》· 第${episode.no}集 · SC-${String(shot.no).padStart(3, '0')} ${shot.title}`,
            fileLabel: output.file.split(/[\\/]/).pop() || output.file,
            createdAt: output.createdAt || 0,
          });
        }
        for (const reference of shot.renderReferences || []) {
          if (!reference.file) continue;
          list.push({
            id: `${project.id}:${episode.id}:${shot.id}:ref:${reference.id}`,
            path: reference.file,
            url: reference.url,
            kind: reference.kind,
            group: `《${project.title || '未命名作品'}》· 第${episode.no}集 · SC-${String(shot.no).padStart(3, '0')} ${shot.title}`,
            fileLabel: reference.file.split(/[\\/]/).pop() || reference.file,
            createdAt: reference.createdAt || 0,
          });
        }
      }
      for (const output of episode.outputs || []) {
        if (!output.file || output.kind === 'subtitle') continue;
        list.push({
          id: `${project.id}:${episode.id}:ep-out:${output.id}`,
          path: output.file,
          url: output.url,
          kind: output.kind === 'final' || output.kind === 'video' || output.kind === 'image' || output.kind === 'audio'
            ? output.kind
            : 'video',
          group: `《${project.title || '未命名作品'}》· 第${episode.no}集 · 整集产物`,
          fileLabel: output.file.split(/[\\/]/).pop() || output.file,
          createdAt: output.createdAt || 0,
        });
      }
    }
  }
  list.sort((a, b) => b.createdAt - a.createdAt);
  candidates.value = list;
}

onMounted(async () => {
  try {
    const r = await api.get<{ projects: DramaProject[] }>('/plugin/clip-mode/drama-projects');
    if (!('error' in r)) {
      projects.value = r.data.projects || [];
    }
  } catch {
    projects.value = [];
  } finally {
    loading.value = false;
    collect();
  }
});
</script>

<style scoped>
.dop-mask {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(6, 10, 16, 0.62);
  display: grid;
  place-items: center;
}
.dop-dialog {
  width: min(620px, calc(100vw - 32px));
  max-height: min(640px, calc(100vh - 64px));
  display: flex;
  flex-direction: column;
  background: #101821;
  border: 1px solid #26333f;
  border-radius: 14px;
  color: #dbe6ee;
  padding: 16px 18px;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.45);
}
.dop-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.dop-head span {
  font-size: 11px;
  letter-spacing: 0.14em;
  color: #7fa3bd;
  text-transform: uppercase;
}
.dop-head h2 {
  margin: 2px 0 0;
  font-size: 15px;
  color: #f2f7fa;
}
.dop-head button {
  border: 1px solid #2c3a47;
  background: transparent;
  color: #9fb4c4;
  border-radius: 8px;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.dop-hint {
  margin: 10px 0 8px;
  font-size: 12px;
  line-height: 1.6;
  color: #8fa6b8;
}
.dop-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #8fa6b8;
  padding-bottom: 8px;
  border-bottom: 1px solid #1e2a35;
}
.dop-checkall {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.dop-list {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 2px;
}
.dop-item {
  display: grid;
  grid-template-columns: auto auto 1fr;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid #1e2a35;
  border-radius: 10px;
  cursor: pointer;
  background: rgba(255, 255, 255, 0.015);
}
.dop-item:hover {
  border-color: #31465a;
}
.dop-tag {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #223140;
  color: #a9c6da;
  white-space: nowrap;
}
.dop-tag.is-final {
  background: #1d4a34;
  color: #8fe0b5;
}
.dop-tag.is-still,
.dop-tag.is-previs {
  background: #243a52;
  color: #9cc4e8;
}
.dop-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dop-main strong {
  font-size: 12.5px;
  color: #e8f1f7;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dop-main small {
  font-size: 11px;
  color: #7e93a4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dop-empty {
  margin: auto;
  text-align: center;
  color: #8fa6b8;
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dop-empty strong {
  color: #c9d8e4;
}
.dop-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid #1e2a35;
}
.dop-btn {
  border: 1px solid #2c3a47;
  background: transparent;
  color: #c9d8e4;
  border-radius: 9px;
  padding: 7px 14px;
  font-size: 12.5px;
  cursor: pointer;
}
.dop-btn.is-primary {
  background: #2e78b8;
  border-color: #2e78b8;
  color: #fff;
}
.dop-btn.is-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
