// 游戏窗 scope 与显式移交的守门测试（2026-10-29）。
//
// 为什么用静态断言：这两处一旦退回"写死 page / 不传 scope"，表现是
// 「游戏窗看得见页面，agent 却操作不到」且**不报错**（最难查的一类）。
// 会话层能真跑的部分见 apps/desktop/test/browser-handoff.test.cjs。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../..');
const BROWSER = readFileSync(resolve(REPO, 'packages/ui/src/views/Browser.vue'), 'utf8');
const GAME_BAR = readFileSync(
  resolve(REPO, 'packages/ui/src/components/browser/GameControlBar.vue'),
  'utf8'
);
const GAME_ANALYSIS = readFileSync(
  resolve(REPO, 'packages/ui/src/components/browser/GameAnalysisPanel.vue'),
  'utf8'
);
const BROWSER_PANEL = readFileSync(
  resolve(REPO, 'packages/ui/src/components/BrowserPanel.vue'),
  'utf8'
);

describe('游戏窗 scope', () => {
  it('Browser.vue 按 isGameWindow 切换 game/page，并传给面板与执行条', () => {
    expect(BROWSER).toContain("from '../utils/modeWindow'");
    expect(BROWSER).toMatch(/isGameWindow\(\)\s*\?\s*'game'\s*:\s*'page'/);
    expect(BROWSER).toMatch(/<BrowserPanel\s+:scope="scope"/);
    expect(BROWSER).toMatch(/<GameControlBar[^>]*:scope="scope"/);
  });

  it('普通 /browser 不显示游戏执行条，只有独立游戏窗挂载它', () => {
    expect(BROWSER).toMatch(/<GameControlBar\s+v-if="isElectron && scope === 'game'"[^>]*:scope="scope"/);
  });

  it('执行条不再把 ensureActiveTab 写死成 page', () => {
    expect(GAME_BAR).not.toMatch(/ensureActiveTab\('page'\)/);
    expect(GAME_BAR).toMatch(/ensureActiveTab\(wantScope\.value\)/);
  });

  it('执行条的「交给智能体代玩」只在游戏窗出现，且**就地代玩**（绑定本窗页面对话会话）', () => {
    expect(GAME_BAR).toMatch(/<template v-if="isGame">[\s\S]*?toggleHandoff/);
    // ★ 2026-11-15 语义修正：移交目标 = 本 tab 的页面对话会话（显式传 convId），
    //   不再回落"主窗最近会话"（旧实现主窗没选会话就死路，逼用户跑回聊天页）。
    expect(GAME_BAR).toContain('api.handoff?.({ tabId: id, convId })');
    expect(GAME_BAR).toContain('pageChat.ensureOwnConversation');
    expect(GAME_BAR).toContain("api.handoffRelease?.");
    // 成功回执必须指向本窗「页面对话」，不能再说"回主窗口"
    expect(GAME_BAR).not.toContain('回到主窗口');
  });

  it('AI 代玩主界面不再暴露按键序列/读状态/关弹窗等开发调试项', () => {
    const template = GAME_BAR.slice(
      GAME_BAR.indexOf('<template>'),
      GAME_BAR.indexOf('</template>'),
    );
    for (const phrase of ['按键序列', '轮数', '开始循环', '读状态', '关弹窗', 'parseKeySequence', 'run_loop']) {
      expect(template, `开发者项「${phrase}」不应出现在用户界面`).not.toContain(phrase);
    }
  });

  it('点击代玩自动清理遮挡弹窗、打开右侧页面对话并写入引导', () => {
    expect(GAME_BAR).toContain("api.action(id, 'dismiss_overlays'");
    expect(GAME_BAR).toContain('pageChat.requestDockOpen(key)');
    expect(GAME_BAR).toContain('pageChat.note(');
    expect(BROWSER_PANEL).toContain('pageChat.dockOpenRequest.seq');
  });

  it('急停不被普通 busy 禁用，并同时中止页面对话任务与按键循环', () => {
    expect(GAME_BAR).toMatch(/class="gc-stop"[\s\S]{0,160}:disabled="panicBusy"/);
    expect(GAME_BAR).toContain('pageChat.stop(key)');
    expect(GAME_BAR).toContain("api.action(id, 'press', { key: 'Escape', fast: true })");
    expect(GAME_BAR).toContain("reason: 'panic'");
  });

  it('分析结果可一键交给 AI 代玩，不要求用户再回主窗', () => {
    expect(GAME_BAR).toContain('@handoff="onAnalysisHandoff"');
    expect(GAME_ANALYSIS).toContain("$emit('handoff')");
    expect(GAME_ANALYSIS).toContain('让 AI 按分析代玩');
  });
});
