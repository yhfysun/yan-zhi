<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Check, Search, Sparkles } from 'lucide-vue-next';
import type {
  DramaProject,
  DramaShot,
  DramaSkillBinding,
  DramaSkillScope,
} from '@yan-zhi/shared';
import { useSkillStore } from '../../stores/skill';

const props = defineProps<{
  project: DramaProject;
  shot: DramaShot;
  sessionSkillIds?: string[];
}>();

const emit = defineEmits<{
  (event: 'set-shot-skill', binding: DramaSkillBinding | undefined): void;
  (event: 'set-project-skill', binding: DramaSkillBinding | undefined): void;
  (event: 'set-session-skills', skillIds: string[]): void;
}>();

const skillStore = useSkillStore();
const query = ref('');

const activeBinding = computed<DramaSkillBinding | undefined>(() => (
  props.shot.skillBinding
  || props.project.productionSkills
  || (props.sessionSkillIds?.length
    ? { skillIds: props.sessionSkillIds, scope: 'session' as const, updatedAt: 0 }
    : undefined)
));
const scope = ref<DramaSkillScope>(activeBinding.value?.scope || 'once');
const selected = ref<string[]>([...(activeBinding.value?.skillIds || [])]);

watch(activeBinding, (binding) => {
  scope.value = binding?.scope || 'once';
  selected.value = [...(binding?.skillIds || [])];
}, { deep: true });

const videoSkills = computed(() => {
  const q = query.value.trim().toLowerCase();
  return skillStore.skills
    .filter((skill) => skill.enabled !== false)
    .filter((skill) => (
      skill.category === '影视创作'
      || skill.id.startsWith('skill_video_')
      || /导演|分镜|广告|验收|镜头|长镜头/.test(`${skill.name} ${skill.description}`)
    ))
    .filter((skill) => !q || `${skill.name} ${skill.description}`.toLowerCase().includes(q))
    .slice(0, 24);
});

function commit(nextScope = scope.value, nextIds = selected.value): void {
  const ids = [...new Set(nextIds)].slice(0, 8);
  selected.value = ids;
  scope.value = nextScope;
  const binding: DramaSkillBinding | undefined = ids.length
    ? { skillIds: ids, scope: nextScope, updatedAt: Date.now() }
    : undefined;
  if (nextScope === 'once') {
    emit('set-shot-skill', binding);
    emit('set-project-skill', undefined);
    emit('set-session-skills', []);
  } else if (nextScope === 'project') {
    emit('set-shot-skill', undefined);
    emit('set-project-skill', binding);
    emit('set-session-skills', []);
  } else {
    emit('set-shot-skill', undefined);
    emit('set-project-skill', undefined);
    emit('set-session-skills', ids);
  }
}

function toggleSkill(id: string): void {
  const next = selected.value.includes(id)
    ? selected.value.filter((item) => item !== id)
    : [...selected.value, id];
  commit(scope.value, next);
}

function setScope(next: DramaSkillScope): void {
  commit(next, selected.value);
}

onMounted(() => {
  if (!skillStore.skills.length) void skillStore.loadSkills();
});
</script>

<template>
  <section class="dsp" aria-label="制作 Skill">
    <header class="dsp-head">
      <span><Sparkles :size="12" />制作 Skill</span>
      <small>{{ selected.length }} 项</small>
    </header>
    <div class="dsp-scopes" role="radiogroup" aria-label="Skill 作用域">
      <button
        v-for="item in ([['once', '本次'], ['project', '本项目'], ['session', '本会话']] as const)"
        :key="item[0]"
        type="button"
        role="radio"
        :aria-checked="scope === item[0]"
        :class="{ 'is-on': scope === item[0] }"
        @click="setScope(item[0])"
      >{{ item[1] }}</button>
    </div>
    <label class="dsp-search">
      <Search :size="12" />
      <input v-model="query" placeholder="搜索 Skill" />
    </label>
    <div v-if="skillStore.loading" class="dsp-empty">加载中…</div>
    <div v-else class="dsp-list">
      <button
        v-for="skill in videoSkills"
        :key="skill.id"
        type="button"
        role="checkbox"
        :aria-checked="selected.includes(skill.id)"
        :class="{ 'is-selected': selected.includes(skill.id) }"
        :title="skill.description"
        @click="toggleSkill(skill.id)"
      >
        <span class="dsp-check"><Check v-if="selected.includes(skill.id)" :size="11" /></span>
        <span class="dsp-copy">
          <strong>{{ skill.name }}</strong>
          <small>{{ skill.description }}</small>
        </span>
      </button>
      <p v-if="!videoSkills.length" class="dsp-empty">没有匹配的影视 Skill</p>
    </div>
  </section>
</template>

<style scoped>
.dsp {
  display: grid;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}
.dsp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dsp-head span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 700;
}
.dsp-head small { color: var(--color-text-tertiary); font-size: 10px; }
.dsp-scopes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
}
.dsp-scopes button,
.dsp-list button {
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
}
.dsp-scopes button {
  min-height: 26px;
  border-radius: 5px;
  font-size: 10px;
}
.dsp-scopes button.is-on {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 650;
}
.dsp-search {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-tertiary);
}
.dsp-search input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 10px;
}
.dsp-list {
  display: grid;
  gap: 4px;
  max-height: 210px;
  overflow: auto;
}
.dsp-list button {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 6px;
  align-items: start;
  min-height: 38px;
  padding: 5px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  text-align: left;
}
.dsp-list button:hover { background: var(--color-surface-hover); }
.dsp-list button.is-selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.dsp-check {
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  margin-top: 1px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--viz-on-solid);
}
.dsp-list button.is-selected .dsp-check { background: var(--color-primary); border-color: var(--color-primary); }
.dsp-copy { min-width: 0; }
.dsp-copy strong,
.dsp-copy small { display: block; }
.dsp-copy strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsp-copy small {
  overflow: hidden;
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 9px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsp-empty { margin: 4px 0; color: var(--color-text-tertiary); font-size: 10px; }
</style>
