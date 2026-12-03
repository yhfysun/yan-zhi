<script setup lang="ts">
import { ref, watch } from 'vue';
import { Save, X } from 'lucide-vue-next';
import type { StoryProject } from '@yan-zhi/shared';

const props = defineProps<{
  open: boolean;
  project: StoryProject;
  saving?: boolean;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'save', patch: {
    bible: StoryProject['bible'];
    memory: NonNullable<StoryProject['memory']>;
  }): void;
}>();

const premise = ref('');
const themes = ref('');
const rules = ref('');
const characters = ref('');
const facts = ref('');
const hooks = ref('');

function lines(value: string): string[] {
  return value.split('\n').map((line) => line.trim()).filter(Boolean);
}

watch(() => props.open, (open) => {
  if (!open) return;
  premise.value = props.project.bible.premise;
  themes.value = props.project.bible.themes.join('\n');
  rules.value = props.project.bible.rules.join('\n');
  characters.value = props.project.bible.characters
    .map((item) => `${item.name}｜${item.role}｜${item.traits.join('、')}`).join('\n');
  facts.value = (props.project.memory?.facts || [])
    .map((item) => `${item.subject}｜${item.predicate}｜${item.object}｜${item.sourceChapter}｜${item.status}`).join('\n');
  hooks.value = (props.project.memory?.hooks || [])
    .map((item) => `${item.description}｜${item.status}｜${item.startChapter}｜${item.expectedPayoff}`).join('\n');
}, { immediate: true });

function submit(): void {
  const bible: StoryProject['bible'] = {
    premise: premise.value.trim(),
    themes: lines(themes.value),
    rules: lines(rules.value),
    characters: lines(characters.value).map((line, index) => {
      const [name = '', role = '', traits = ''] = line.split('｜');
      return {
        id: props.project.bible.characters[index]?.id || `character-${index + 1}`,
        name: name.trim(),
        role: role.trim() || '人物',
        traits: traits.split(/[、,]/u).map((item) => item.trim()).filter(Boolean),
      };
    }).filter((item) => item.name),
    locations: props.project.bible.locations,
  };
  const factStatuses = ['observed', 'confirmed', 'rejected'];
  const hookStatuses = ['open', 'progressing', 'deferred', 'resolved'];
  emit('save', {
    bible,
    memory: {
      facts: lines(facts.value).map((line, index) => {
        const [subject = '', predicate = '', object = '', chapter = '1', status = 'observed'] = line.split('｜');
        return {
          id: props.project.memory?.facts[index]?.id || `fact-${index + 1}`,
          subject: subject.trim(),
          predicate: predicate.trim() || '关联',
          object: object.trim(),
          sourceChapter: Number(chapter) || 1,
          status: factStatuses.includes(status.trim()) ? status.trim() as 'observed' : 'observed',
        };
      }).filter((item) => item.subject && item.object),
      hooks: lines(hooks.value).map((line, index) => {
        const [description = '', status = 'open', chapter = '1', payoff = ''] = line.split('｜');
        return {
          id: props.project.memory?.hooks[index]?.id || `hook-${index + 1}`,
          description: description.trim(),
          status: hookStatuses.includes(status.trim()) ? status.trim() as 'open' : 'open',
          startChapter: Number(chapter) || 1,
          expectedPayoff: payoff.trim(),
        };
      }).filter((item) => item.description),
    },
  });
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="novel-sheet-mask" @click.self="emit('close')">
      <section class="novel-work-sheet" role="dialog" aria-modal="true" aria-labelledby="novel-memory-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">STORY MEMORY</span>
            <h2 id="novel-memory-title">故事圣经与长期记忆</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-sheet-body">
          <label class="novel-field"><span>故事前提</span><textarea v-model="premise" rows="3"></textarea></label>
          <div class="novel-form-grid">
            <label class="novel-field"><span>主题（每行一条）</span><textarea v-model="themes" rows="4"></textarea></label>
            <label class="novel-field"><span>世界规则（每行一条）</span><textarea v-model="rules" rows="4"></textarea></label>
          </div>
          <label class="novel-field"><span>人物（姓名｜身份｜特征，用顿号分隔）</span><textarea v-model="characters" rows="4"></textarea></label>
          <label class="novel-field"><span>事实（主体｜关系｜对象｜来源章｜状态）</span><textarea v-model="facts" rows="5"></textarea></label>
          <label class="novel-field"><span>伏笔（描述｜状态｜起始章｜预期回收）</span><textarea v-model="hooks" rows="4"></textarea></label>
        </div>
        <footer class="novel-dialog-foot">
          <button type="button" class="novel-button" @click="emit('close')">取消</button>
          <button type="button" class="novel-button novel-button-primary" :disabled="saving" @click="submit">
            <Save :size="15" /> 保存记忆
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
