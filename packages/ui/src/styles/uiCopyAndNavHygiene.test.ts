// 整体 UI 优化守门测试（2027-01-02）
//   ① 侧栏分组对齐术语概念表：资讯/平台配置从「工作台」拆出
//   ② 图标去重：模型平台、团队工作台、平台工作台不得共用 Cpu
//   ③ 空态禁止孤句：必须带下一步动作引导
//   ④ 全仓文案体检脚本 findings=0（注释不误报）
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../..');
const readRepo = (p: string) => readFileSync(resolve(REPO, p), 'utf8');
const sideNav = readRepo('packages/ui/src/components/SideNav.vue');

function navLine(path: string): string {
  const line = sideNav.split(/\r?\n/).find((l) => l.includes(`path: '${path}'`));
  expect(line, `SideNav 缺少 ${path} 入口`).toBeTruthy();
  return line!;
}

describe('侧栏分组与图标去重', () => {
  it('资讯与平台配置从「工作台」拆出，对齐术语概念表', () => {
    expect(navLine('/news')).toContain("group: '资讯'");
    expect(navLine('/sentiment')).toContain("group: '资讯'");
    expect(navLine('/models')).toContain("group: '平台配置'");
    expect(navLine('/team')).toContain("group: '平台配置'");
    expect(navLine('/chat')).toContain("group: '工作台'");
    expect(navLine('/page-assets')).toContain("group: '系统'");
  });

  it('模型平台 / 团队工作台 / 平台工作台 图标各不相同', () => {
    const model = navLine('/models').match(/icon: (\w+)/)?.[1];
    const team = navLine('/team').match(/icon: (\w+)/)?.[1];
    const platform = navLine('/admin/enterprise').match(/icon: (\w+)/)?.[1];
    expect(model).toBe('Cpu');
    expect(team).toBe('UserFilled');
    expect(platform).toBe('DataLine');
    expect(new Set([model, team, platform]).size).toBe(3);
  });
});

describe('空态文案带行动引导', () => {
  const targets = [
    'packages/ui/src/components/chat/ChartFileCard.vue',
    'packages/ui/src/components/chat/DataQueryWorkbench.vue',
    'packages/ui/src/components/dashboard/DashboardWidgetCard.vue',
    'packages/ui/src/components/marketplace/MarketplaceShell.vue',
    'packages/ui/src/components/news/NewsQuoteDetail.vue',
    'packages/ui/src/views/LlmLogs.vue',
    'packages/ui/src/views/Sentiment.vue',
    'packages/ui/src/components/design-studio/designStudioDrawingPackage.ts',
  ];

  it.each(targets)('%s 不含「暂无数据 / 当前条件无数据 / 无数据」孤句', (p) => {
    const src = readRepo(p)
      .replace(/<!--[\s\S]*?-->/g, '')
      .split(/\r?\n/)
      .filter((l) => !/^\s*(\/\/|\*)/.test(l))
      .join('\n');
    expect(src).not.toMatch(/暂无数据|当前条件无数据|>无数据<|'无数据'|"无数据"/);
  });

  it('空态说明给出下一步动作', () => {
    expect(readRepo('packages/ui/src/components/marketplace/MarketplaceShell.vue'))
      .toContain('试试切换分类或搜索');
    expect(readRepo('packages/ui/src/views/LlmLogs.vue'))
      .toContain('试试清空筛选');
  });
});

describe('整页空态与单行页头', () => {
  it('发布中心与定时任务统一单行页头，不再双层页头 + 1180px 限宽', () => {
    for (const p of [
      'packages/ui/src/views/PublishQueue.vue',
      'packages/ui/src/views/ScheduledTasks.vue',
    ]) {
      const src = readRepo(p);
      expect(src, p).not.toContain('min(1180px');
      expect(src, p).not.toContain('page-head');
    }
    const pub = readRepo('packages/ui/src/views/PublishQueue.vue');
    expect(pub).toContain('发布动作仍由你批准');
    expect(pub).toContain('.publish-content :deep(.pq-tab:has(.pq-empty))');
    expect(readRepo('packages/ui/src/components/chat/PublishQueueTab.vue'))
      .toContain('连接平台账号');
  });

  it('目标追踪零数据不用大图标空态，且失败有真实错误反馈', () => {
    const src = readRepo('packages/ui/src/components/chat/GoalTrackPanel.vue');
    expect(src).not.toContain('<el-empty');
    expect(src).toContain('chatStore.goalMode = true');
    expect(src).toContain('loadError.value');
  });
});

describe('技能创建器与知识库分段回归', () => {
  it('SKILL.md 导入与 zip 导入函数名不冲突，知识库分段 computed 正确解包 ref', () => {
    const lsm = readRepo('packages/ui/src/views/skill-market/LocalSkillMarket.vue');
    expect(lsm).toContain("const importMd = ref('')");
    expect(lsm).toContain('function openImportDialog()');
    expect(lsm).not.toContain('function importMd()');
    expect(readRepo('packages/ui/src/views/Knowledge.vue'))
      .toContain('docChunksMap.value[selectedDoc.value.id]?.items');
  });
});

describe('模型平台栅格与重复副本', () => {
  it('默认铺满三列，仅详情面板打开时封顶 460px；清单在唯一展示出口去重', () => {
    const models = readRepo('packages/ui/src/views/Models.vue');
    expect(models).toContain(':class="{ \'has-detail\': splitOpen }"');
    expect(models).toContain('grid-template-columns: repeat(auto-fill, minmax(340px, 1fr))');
    expect(models).toContain('.models-body.has-detail .platform-grid');
    expect(models).toContain('dedupePlatformList(store.platforms)');
  });
});

describe('免费 Token 中心文案真实性', () => {
  it('厂商控制台开关写明归属，接入入口如实描述为填密钥而非一键', () => {
    const presets = readRepo('packages/shared/src/model-providers.ts');
    expect(presets).toContain('需在百炼控制台开启「用完即停」防超额');
    expect(presets).toContain('在火山引擎控制台开「安心体验」防超额');
    const center = readRepo('packages/ui/src/views/FreeTokenCenter.vue');
    expect(center).toContain('填入密钥接入');
    expect(center).not.toContain('>一键接入<');
    expect(center).toContain('wizardPresetKey.value = presetKey');
    expect(center).toContain(':preset-key="wizardPresetKey"');
    expect(readRepo('packages/ui/src/components/model-onboarding/ModelOnboardingWizard.vue'))
      .toContain('presetKey?: string');
  });
});

describe('右侧栏工作台快捷视图', () => {
  it('三按钮在面板内直接查看，不跳走整页，同时保留独立页出口', () => {
    const ctx = readRepo('packages/ui/src/components/chat/ChatContextSidebar.vue');
    expect(ctx).toContain("<ChatContextQuickView");
    expect(ctx).toContain("quickView = 'task-board'");
    expect(ctx).toContain("quickView = 'publish-queue'");
    expect(ctx).toContain("quickView = 'audit'");
    expect(ctx).not.toContain("openRoute('/task-board')");
    expect(ctx).not.toContain("openRoute('/publish-queue')");
    expect(ctx).not.toContain("openRoute('/audit')");
    const qv = readRepo('packages/ui/src/components/chat/ChatContextQuickView.vue');
    expect(qv).toContain("<PublishQueueTab");
    expect(qv).toContain('<AuditTimeline v-else-if="view === \'audit\'" embedded />');
    expect(qv).toContain('独立页打开 ↗');
  });
});

describe('全仓文案体检', () => {
  it('findings=0 且注释不误报', () => {
    const out = execFileSync(process.execPath, [resolve(REPO, 'scripts/audit-ui-copy.cjs')], {
      encoding: 'utf8',
    });
    expect(out).toContain('findings=0');
    const script = readRepo('scripts/audit-ui-copy.cjs');
    expect(script).toContain('<!--[\\s\\S]*?-->');
    expect(script).toContain('/^\\s*(\\/\\/|\\*)/');
  });
});
