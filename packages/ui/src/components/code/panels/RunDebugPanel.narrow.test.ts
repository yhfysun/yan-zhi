import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(resolve(__dirname, 'RunDebugPanel.vue'), 'utf8');

describe('RunDebugPanel 窄栏控制条', () => {
  const ctrl = SRC.slice(SRC.indexOf('class="rdp-ctrl"'), SRC.indexOf('<!-- ===== 配置编辑表单'))!;

  it('运行/调试/停止三按钮纯图标，不渲染中文文字', () => {
    expect(ctrl).toContain('class="rdp-run"');
    expect(ctrl).toContain('class="rdp-run debug"');
    expect(ctrl).toContain('class="rdp-stop"');
    for (const m of ctrl.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
      expect(m[1].replace(/<[\s\S]*?>/g, '').trim()).toBe('');
    }
  });

  it('图标按钮保留 title 与 tooltip 文案', () => {
    expect(ctrl).toContain('content="运行"');
    expect(ctrl).toContain('content="停止"');
    expect(ctrl).toContain(':content="debugHint"');
    expect(ctrl).toContain('title="运行"');
    expect(ctrl).toContain('title="停止"');
  });

  it('按钮固定 30px，不参与 flex 拉伸（180px 窄栏不换行）', () => {
    const css = SRC.slice(SRC.indexOf('<style scoped>'));
    expect(css).toContain('flex: 0 0 30px; width: 30px; height: 28px;');
    expect(css).not.toMatch(/\.rdp-run\s*\{[^}]*flex:\s*1/);
    expect(css).not.toMatch(/\.rdp-stop\s*\{[^}]*width:\s*66px/);
  });
});
