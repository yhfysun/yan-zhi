// 模式切换「场景标记跨模式残留」守门测试（2026-12-29 用户实报）。
//
// 事故形态：从店铺运营切回办公，「新任务」草稿态输入区仍显示绿色「店铺运营」chip；
// 发首条消息时 useChat.ts:3868 还会把店铺场景提示词写进新会话 system_prompt，
// 并按 shop 的 skillKeywords 自动挂载选品 / Listing 技能。
//
// 根因：sceneMode 读 localStorage 全局单键 yz_scene_mode（不带模式前缀），
// startNewChat 只给 code/wf/shop 调 setScene，缺少 office 及其他模式的归零分支；
// App.vue 切模式也没有按目标模式收口。2026-09-27 曾修过同类问题
// （resetSceneForTaskMode 只接在任务模式路径上），本测试钉住完整闭环：
//   1) 归零函数只清场景标记，不动智能体与挂载；
//   2) startNewChat 非模式场景分支必须归零；
//   3) App.vue 模式切换先归零、再恢复智能体与会话。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../../..');
const readRepo = (p: string) => readFileSync(resolve(REPO, p), 'utf8');
/** 剥注释（含行注释/块注释）——不断干净会被注释里的示例代码骗到 */
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const USE_CHAT = strip(readRepo('packages/ui/src/composables/chat/useChat.ts'));
const APP = strip(readRepo('packages/ui/src/App.vue'));

/** 取签名之后到下一个顶层函数之前的内容（同 task-mode-agent-binding.test.ts 口径） */
function fnAfter(src: string, signature: string): string {
  const start = src.indexOf(signature);
  expect(start, `★ 找不到 ${signature}`).toBeGreaterThan(-1);
  const after = src.slice(start + signature.length);
  const end = after.search(/\n  (?:async )?function /);
  return after.slice(0, end > 0 ? end : undefined);
}

describe('模式切换 · 场景标记不得跨模式残留', () => {
  it('resetSceneForTaskMode 只清场景标记，不动智能体与挂载', () => {
    const body = fnAfter(USE_CHAT, 'function resetSceneForTaskMode()');
    expect(body).toMatch(/sceneMode\.value = ''/);
    expect(body).toMatch(/sceneSkillCount\.value = 0/);
    expect(body).toMatch(/persistScene\(\)/);
    expect(body, '归零函数不得改智能体（会把模式恢复的助手顶掉）')
      .not.toMatch(/onAgentSwitch\(/);
    expect(body, '归零函数不得改挂载（挂载由智能体/任务模式接管）')
      .not.toMatch(/mountedSkillIds/);
  });

  it('useChat 导出场景归零函数，供 App.vue 模式切换收口', () => {
    const tail = USE_CHAT.slice(USE_CHAT.lastIndexOf('return {'));
    expect(tail).toMatch(/resetSceneForTaskMode/);
  });

  it('startNewChat 的 code/wf/shop 分支后有 else 归零（办公等模式不带旧场景）', () => {
    const body = fnAfter(USE_CHAT, 'async function startNewChat(');
    expect(body).toMatch(/setScene\('code'\)/);
    expect(body).toMatch(/setScene\('wf'\)/);
    expect(body).toMatch(/setScene\('shop'\)/);
    expect(body, '★★ 非 code/wf/shop 模式的新任务未清 yz_scene_mode 全局场景标记')
      .toMatch(/else\s*\{[^}]*resetSceneForTaskMode\(\)/);
  });

  it('App.vue 模式切换先归零场景，再恢复智能体与会话', () => {
    const watchIdx = APP.indexOf('watch(activeMode, async (m, old)');
    expect(watchIdx).toBeGreaterThan(-1);
    const watchBody = APP.slice(watchIdx, APP.indexOf('\n  });', watchIdx));
    const resetIdx = watchBody.indexOf('chat.resetSceneForTaskMode()');
    expect(resetIdx, '★★ 模式切换未清场景标记（shop → office 会残留「店铺运营」chip）')
      .toBeGreaterThan(-1);
    expect(watchBody.indexOf('chat.onAgentSwitch(agentId, false)'), '场景归零必须早于智能体恢复')
      .toBeGreaterThan(resetIdx);
    expect(watchBody.indexOf('chat.startNewChat('), '场景归零必须早于新草稿建立')
      .toBeGreaterThan(resetIdx);
  });
});
