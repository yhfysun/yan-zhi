import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(resolve(__dirname, 'DramaWorkbench.vue'), 'utf8');
const INPUT = readFileSync(resolve(__dirname, '../components/chat/ChatInputArea.vue'), 'utf8');
const RUN = readFileSync(resolve(__dirname, '../components/drama/DirectorRunCanvas.vue'), 'utf8');
const ASSISTANT = readFileSync(resolve(__dirname, '../components/drama/DirectorAssistantPanel.vue'), 'utf8');
const CLIP = readFileSync(resolve(__dirname, 'ClipWorkbench.vue'), 'utf8');
const USE_CHAT = readFileSync(resolve(__dirname, '../composables/chat/useChat.ts'), 'utf8');
const MODE = readFileSync(resolve(__dirname, '../stores/mode.ts'), 'utf8');

describe('DramaWorkbench dual-mode contract', () => {
  it('keeps the human workbench mounted while AI mode takes over the main canvas', () => {
    expect(SOURCE).toContain('v-show="lead === \'human\'"');
    expect(SOURCE).toContain('DirectorRunCanvas');
    expect(SOURCE).toContain('DirectorAssistantPanel');
    expect(SOURCE).toContain('@open-library="openDirectorLibrary"');
    expect(SOURCE).toContain('studioRef.value?.backToLibrary()');
  });

  it('hides the generic agent picker and edit bar in fixed director modes', () => {
    expect(INPUT).toContain('hideAgentBar');
    expect(INPUT).toContain('v-if="!agentBarHidden"');
    expect(INPUT).toContain('agentSwitchLocked');
    expect(RUN).toContain('hide-agent-bar');
    expect(ASSISTANT).toContain('hide-agent-bar');
    expect(CLIP).toContain('hide-agent-bar');
    expect(INPUT).toMatch(/if \(def\.run === 'agent'\) \{\s*ElMessage\.info\('主智能体跟随当前模式自动选择/);
    expect(MODE).toContain('function isFixedAgentMode');
    for (const mode of ['dev', 'wf', 'rpa', 'clip', 'director', 'design-studio', 'cnc-studio', 'electronics-studio', 'shop', 'learning', 'game-studio']) {
      expect(MODE).toContain(`'${mode}'`);
    }
  });

  it('closes stale agent editing when switching modes', () => {
    expect(USE_CHAT).toMatch(/watch\(activeMode,[\s\S]{0,220}showAgentEdit\.value = false/);
    expect(USE_CHAT).toMatch(/watch\(activeMode,[\s\S]{0,260}editingAgent\.value = null/);
    expect(USE_CHAT).toContain('!fromModePreset && isFixedAgentMode(activeMode.value)');
  });

  it('starts production in the director workspace instead of navigating to chat-detail', () => {
    expect(SOURCE).not.toContain("router.push({ name: 'chat-detail'");
    expect(SOURCE).toContain("setLead('director', 'ai')");
  });

  it('upgrades image creation type to project-based visual studio while keeping key and free-generation fallback', () => {
    expect(SOURCE).toContain("key: 'image'");
    expect(SOURCE).toContain("label: '视觉创作'");
    expect(SOURCE).toContain("defineAsyncComponent");
    expect(SOURCE).toContain("VisualCreationWorkbench.vue");
    expect(SOURCE).toContain("imageSubMode = ref<'project' | 'free'>('project')");
    expect(SOURCE).toContain('自由生成');
  });

  it('uses a unified category project rail + wizard for every non-drama creation type', () => {
    expect(SOURCE).toContain('MediaProjectRail');
    expect(SOURCE).toContain('MediaProjectWizard');
    expect(SOURCE).toContain('MediaCategoryWorkspace');
    expect(SOURCE).toContain('ms-category-shell');
    expect(SOURCE).not.toContain('ms-team-chips');
    expect(SOURCE).not.toContain('MULTIMEDIA STUDIO</span>');
  });

  it('replaces the office welcome page in the multimedia AI lead with a project-aware welcome slot', () => {
    expect(SOURCE).toContain('<template #welcome>');
    expect(SOURCE).toContain('ms-quick-welcome');
    expect(SOURCE).toContain('直接下达本次创作指令');
  });

  it('opens the AI clip-project start card by default and keeps it mutually exclusive with the empty state', () => {
    expect(CLIP).toContain('const aiStartOpen = ref(true)');
    expect(CLIP).toContain("v-if=\"lead === 'ai' && aiStartOpen\"");
    expect(CLIP).toContain('v-if="!(lead === \'ai\' && aiStartOpen)"');
    expect(CLIP).toContain('aiStartOpen.value = false;');
  });

  it('adds search and stage filter to the drama production studio library with a logline field', () => {
    const STUDIO = readFileSync(resolve(__dirname, '../components/drama/DramaProductionStudio.vue'), 'utf8');
    expect(STUDIO).toContain('libraryQuery');
    expect(STUDIO).toContain('libraryStage');
    expect(STUDIO).toContain('filteredProjects');
    expect(STUDIO).toContain('ds-works-wrap');
    expect(STUDIO).toContain('newProject.logline');
  });
});
