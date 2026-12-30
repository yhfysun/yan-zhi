import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const TASK_LIST = readFileSync(resolve(__dirname, 'TaskListSection.vue'), 'utf8');
const SPACE_STORE = readFileSync(resolve(__dirname, '../../stores/space.ts'), 'utf8');
const CODE_WORKBENCH = readFileSync(resolve(__dirname, '../../views/CodeWorkbench.vue'), 'utf8');
const MODE_TASK_VIEWS = {
  workflow: readFileSync(resolve(__dirname, '../../views/WorkflowWorkbench.vue'), 'utf8'),
  shop: readFileSync(resolve(__dirname, '../../views/plugin/ShopConsole.vue'), 'utf8'),
  learning: readFileSync(resolve(__dirname, '../../views/LearningV2.vue'), 'utf8'),
  officeWorkbench: readFileSync(resolve(__dirname, '../../views/office/OfficeWorkbench.vue'), 'utf8'),
  officeSidebar: readFileSync(resolve(__dirname, '../office/OfficeAiSidebar.vue'), 'utf8'),
  novel: readFileSync(resolve(__dirname, '../novel/NovelAiEntry.vue'), 'utf8'),
  design: readFileSync(resolve(__dirname, '../design-studio/DesignStudioAssistant.vue'), 'utf8'),
  cnc: readFileSync(resolve(__dirname, '../cnc-studio/CncAssistant.vue'), 'utf8'),
  electronics: readFileSync(resolve(__dirname, '../electronics/ElectronicsAssistant.vue'), 'utf8'),
};
const CHAT_SIDEBAR = readFileSync(resolve(__dirname, '../chat/ChatSidebar.vue'), 'utf8');
const COMMAND_PALETTE = readFileSync(resolve(__dirname, '../common/CommandPalette.vue'), 'utf8');
const CHAT_STORE = readFileSync(resolve(__dirname, '../../stores/chat.ts'), 'utf8');
const OPS_CONSOLE = readFileSync(resolve(__dirname, '../../views/plugin/OpsConsole.vue'), 'utf8');
const SPACE_TREE = readFileSync(resolve(__dirname, '../../../../../apps/server/src/services/space-tree.ts'), 'utf8');
const CONVERSATIONS_ROUTE = readFileSync(resolve(__dirname, '../../../../../apps/server/src/routes/conversations.ts'), 'utf8');

describe('多模式任务树与目录隔离', () => {
  it('开发/运维/安全任务列表复用当前模式的可见目录与会话过滤', () => {
    expect(TASK_LIST).toContain("from '../../utils/task-mode-visibility'");
    expect(TASK_LIST).toContain('conversationVisibleInMode(c, activeMode.value)');
    expect(TASK_LIST).toContain('visibleRootSpaces.value');
    expect(TASK_LIST).toContain('visibleChildSpacesOf(sp.id)');
    expect(TASK_LIST).not.toContain('v-for="sp in spaceStore.spaces"');
    expect(OPS_CONSOLE).toContain('conversationVisibleInMode(conv, activeMode.value)');
    expect(OPS_CONSOLE).toContain('visibleTaskSpaceIds(spaceStore.spaces');
  });

  it('任务列表按父目录 → 子目录 → 任务渲染树形层级', () => {
    expect(TASK_LIST).toContain('v-for="child in grp.children || []"');
    expect(TASK_LIST).toContain('class="tls-group tls-subgroup"');
    expect(TASK_LIST).toContain('v-for="c in child.convs"');
    expect(TASK_LIST).toContain('v-for="c in grp.convs"');
    expect(TASK_LIST).toContain('visibleTaskSpaceSubtreeIds');
  });

  it('固定项目的任务筛选包含子目录任务，不再只筛父 spaceId', () => {
    expect(TASK_LIST).toContain('scopedSpaceIdSet.value.has(c.spaceId)');
    expect(CODE_WORKBENCH).toContain('visibleTaskSpaceSubtreeIds');
    expect(CODE_WORKBENCH).toContain('scopedIds.has(c.spaceId)');
  });

  it('按目录打开项目时把当前模式显式加入目录 modes', () => {
    expect(SPACE_STORE).toContain('findOrCreateByDirPath(dirPath: string, mode = \'office\')');
    expect(SPACE_STORE).toContain('createSpace({ name, dirPath, modes: [targetMode] })');
    expect(SPACE_STORE).toContain('[...new Set([...currentModes, targetMode])]');
    expect(CODE_WORKBENCH).toContain('findOrCreateByDirPath(code.projectDir, activeMode.value)');
  });

  it('各模式私有任务列表/自动选任务同样使用统一模式过滤', () => {
    for (const [name, source] of Object.entries(MODE_TASK_VIEWS)) {
      expect(source, `${name} 未接统一模式可见性`).toContain('conversationVisibleInMode');
    }
    expect(MODE_TASK_VIEWS.workflow).toContain('v-for="c in workflowConversations"');
    expect(MODE_TASK_VIEWS.shop).toContain('buildShopProjects(shopVisibleConversations.value)');
    expect(MODE_TASK_VIEWS.learning).toContain("conversationVisibleInMode(conversation, 'learning')");
  });

  it('办公侧栏移动菜单、命令面板、本地库和计数都不绕过模式隔离', () => {
    expect(CHAT_SIDEBAR).toContain('for (const p of visibleRootSpaces.value)');
    expect(CHAT_SIDEBAR).toContain('visibleChildSpacesOf(p.id)');
    expect(COMMAND_PALETTE).toContain('conversationVisibleInMode(c, activeMode.value)');
    expect(COMMAND_PALETTE).toContain('visibleTaskSpaceIds(spaceStore.spaces');
    expect(CHAT_STORE).toContain("instr(COALESCE(modes_json, ''), '\"' || ? || '\"') > 0");
    expect(CHAT_STORE).toContain('/conversations/counts?mode=');
    expect(CONVERSATIONS_ROUTE).toContain('const modeSql = mode && isValidMode(mode)');
    expect(SPACE_TREE).toContain('const parentModes = modesOf(parent.modes_json)');
    expect(SPACE_TREE).toContain('JSON.stringify(parentModes)');
  });
});
