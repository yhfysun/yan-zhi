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
});
