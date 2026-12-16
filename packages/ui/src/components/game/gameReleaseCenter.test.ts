import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const RELEASE = readFileSync(resolve(__dirname, 'GameReleaseCenter.vue'), 'utf8');
const EDITOR = readFileSync(resolve(__dirname, '../../views/GameProjectEditor.vue'), 'utf8');
const WORKBENCH = readFileSync(resolve(__dirname, '../../views/GameStudioWorkbench.vue'), 'utf8');

describe('游戏发布中心', () => {
  it('编辑器增加独立发布工作区，承载目标配置、构建、开发版上传和记录', () => {
    expect(EDITOR).toContain('data-test="release-trigger"');
    expect(EDITOR).toContain('@open-ai="askAi"');
    expect(RELEASE).toContain('从账号自动匹配');
    expect(RELEASE).toContain('构建当前 revision');
    expect(RELEASE).toContain('上传开发版');
    expect(RELEASE).toContain('最近记录');
    expect(RELEASE).toContain('模拟测试');
    expect(RELEASE).toContain('官方编辑器');
  });

  it('发布操作诚实分层，上传前确认且不冒充提审或上线', () => {
    expect(RELEASE).toContain('这不会提交审核或正式上线');
    expect(RELEASE).toContain('尚未提交审核或上线');
    expect(RELEASE).toContain('支付宝小游戏先完成真实构建');
    expect(RELEASE).toContain('minidev');
    expect(RELEASE).toContain('Steam 只上传到非 default 测试分支');
    expect(RELEASE).toContain("confirm: true");
  });

  it('账号连接只展示状态和资源，不展示密钥明文', () => {
    expect(RELEASE).toContain('/plugin/game-studio/platform/connections');
    expect(RELEASE).toContain('密钥不会明文回显');
    expect(RELEASE).not.toContain('secret:');
    expect(RELEASE).not.toContain('privateKey:');
  });

  it('工作室可新建 Godot 2D 工程并导入 Cocos / Godot 工程', () => {
    expect(WORKBENCH).toContain('Godot 2D');
    expect(WORKBENCH).toContain('/plugin/game-studio/projects/import');
    expect(WORKBENCH).toContain('导入 Cocos / Godot');
  });

  it('工作室首屏标题保持紧凑，不再用大号营销标题挤占工程区', () => {
    expect(WORKBENCH).not.toContain('clamp(28px, 3vw, 42px)');
    expect(WORKBENCH).toContain('font-size: 20px;');
    expect(WORKBENCH).toContain('.gs-studio-title h2 { font-size: 18px; }');
    expect(WORKBENCH).toContain('grid-template-columns: auto minmax(0, 1fr);');
  });

  it('发布中心根节点铺满容器，窄屏顶栏不长期粘滞占用内容区', () => {
    expect(RELEASE).toContain('flex: 1;');
    expect(RELEASE).toContain('width: 100%;');
    expect(RELEASE).toContain('.gr-topbar { position: static; }');
  });

  it('按状态给出唯一下一步，并把疑难资源同步交给制作人继续执行', () => {
    expect(RELEASE).toContain('const nextStep = computed');
    expect(RELEASE).toContain('下一步');
    expect(RELEASE).toContain('让制作人同步资源');
    expect(RELEASE).toContain('askAiToSyncResources');
    expect(RELEASE).toContain('game_platform_resource_sync');
    expect(RELEASE).toContain('game_target_auto_configure');
    expect(RELEASE).toContain('登录平台');
    expect(RELEASE).toContain('同步资源');
    expect(RELEASE).toContain('匹配目标');
  });
});
