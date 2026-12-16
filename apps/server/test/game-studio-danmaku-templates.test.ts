// 弹幕玩法模板生成（game-studio · 直播互动）
// 守门点：五个玩法齐备、生成的工程自包含、接了弹幕钩子与确定性系统钩子。
// 这些断言直接盯「生成出来的游戏源码」，防止改模板生成器时把钩子改丢——
// 钩子一旦丢失，直播互动与仿真会静默降级（游戏照常能玩，但弹幕没反应）。
import { describe, expect, it } from 'vitest';
import { DANMAKU_PLAY_SPECS, buildDanmakuPlayFiles } from '../src/plugins/game-studio/danmaku-templates.js';

describe('弹幕玩法模板生成', () => {
  it('五个玩法齐备，且与 live 引擎 key 对应', () => {
    expect(DANMAKU_PLAY_SPECS.map((s) => s.key)).toEqual(['chibi', 'stars', 'debate', 'surname', 'mbti']);
    expect(DANMAKU_PLAY_SPECS).toHaveLength(5);
  });

  it('每个玩法都生成 index.html / src/main.js / README.md', () => {
    for (const spec of DANMAKU_PLAY_SPECS) {
      const files = buildDanmakuPlayFiles(spec);
      expect(files.map((f) => f.path)).toEqual(['index.html', 'src/main.js', 'README.md']);
      const html = files.find((f) => f.path === 'index.html')!.content;
      expect(html).toContain('<canvas id="game"');
      expect(html).toContain('./src/main.js');
      // 内联空图标：避免 favicon 404 被证据面板当错误
      expect(html).toContain('<link rel="icon" href="data:," />');
    }
  });

  it('生成源码接入弹幕钩子与确定性仿真钩子', () => {
    for (const spec of DANMAKU_PLAY_SPECS) {
      const js = buildDanmakuPlayFiles(spec).find((f) => f.path === 'src/main.js')!.content;
      expect(js).toContain('window.__yzDanmakuHandler = applyDanmaku');
      expect(js).toContain('window.__yzGameTestHooks');
      expect(js).toContain('replay:');
      // 没有宿主时静默：__yzDanmaku 兜底占位
      expect(js).toContain('window.__yzDanmaku = window.__yzDanmaku ||');
      expect(js).toContain('function stableSide(user)');
      expect(js).toContain("if (text === '1' || text === '2')");
      expect(js).toContain('const side = sideForUser(user);');
      expect(js).toContain('joined: { a: state.joined.a, b: state.joined.b }');
    }
  });

  it('阵营/门槛/起始值写进源码，Remix 后可直接改', () => {
    for (const spec of DANMAKU_PLAY_SPECS) {
      const js = buildDanmakuPlayFiles(spec).find((f) => f.path === 'src/main.js')!.content;
      expect(js).toContain(`const GATE = ${spec.gate};`);
      expect(js).toContain(`const START_AT = ${spec.startAt};`);
      expect(js).toContain(`const TEAM = ${spec.team};`);
      expect(js).toContain(JSON.stringify(spec.sideA));
      expect(js).toContain(JSON.stringify(spec.sideB));
    }
  });

  it('飘字用单调递增计数分轨（按列表长度会在过期后归零、全挤一行）', () => {
    const js = buildDanmakuPlayFiles(DANMAKU_PLAY_SPECS[0]).find((f) => f.path === 'src/main.js')!.content;
    expect(js).toContain('state.floatSeq++ % LANES');
  });

  it('生成源码语法可解析，并带统一 HUD / 反馈与姓氏白名单', () => {
    for (const spec of DANMAKU_PLAY_SPECS) {
      const js = buildDanmakuPlayFiles(spec).find((f) => f.path === 'src/main.js')!.content;
      expect(() => new Function(js)).not.toThrow();
      expect(js).toContain('function fitCanvas()');
      expect(js).toContain('function drawHeader(g, now)');
      expect(js).toContain('function feedback(side, power)');
      expect(js).toContain('const SURNAME_TABLE = {');
      expect(js).toContain('function surnameToken(text)');
    }
  });
});
