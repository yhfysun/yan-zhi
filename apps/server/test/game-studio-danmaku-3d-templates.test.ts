import { describe, expect, it } from 'vitest';
import { THREE_PLAY_SPECS, buildThreePlayFiles } from '../src/plugins/game-studio/danmaku-3d-templates.js';

describe('3D 弹幕玩法模板生成', () => {
  it('保留弹幕、仿真与直播互动入口', () => {
    const spec = THREE_PLAY_SPECS[0];
    const files = buildThreePlayFiles(spec, 'export {}', '', []);
    const js = files.find((f) => f.path === 'src/main.js')!.content;
    expect(js).toContain('window.__yzDanmakuHandler = applyDanmaku');
    expect(js).toContain('window.__yzGameTestHooks');
    expect(js).toContain('function stableSide(user)');
    expect(js).toContain("if (text === '1' || text === '2')");
    expect(js).toContain('const side = sideForUser(user);');
    expect(js).toContain('joined: { a: state.joined.a, b: state.joined.b }');
  });

  it('生成可解析的 3D 战场脚本：使用题材素材、自适应镜头与新版 HUD', () => {
    const spec = THREE_PLAY_SPECS[0];
    const files = buildThreePlayFiles(spec, 'export {}', '', []);
    const js = files.find((f) => f.path === 'src/main.js')!.content;
    expect(() => new Function(js.replace(/^import .*$/m, ''))).not.toThrow();
    expect(js).toContain('TEX.ship');
    expect(js).toContain('TEX.soldier');
    expect(js).toContain('function makeIslet');
    expect(js).toContain('function updateLayout()');
    expect(js).toContain('MAX_SPARKS = 260');
    expect(js).toContain("if (e.key === 'r' || e.key === 'R') resetState(42)");
    const html = files.find((f) => f.path === 'index.html')!.content;
    expect(html).toContain('id="hud"');
    expect(html).toContain('id="event"');
    expect(html).toContain('id="banner"');
  });
});
