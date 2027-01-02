import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = readFileSync(resolve(__dirname, 'ClipWorkbench.vue'), 'utf8');

describe('剪辑项目空态起步体验', () => {
  it('AI 起始卡默认展开，首屏不再只有一行空白标题', () => {
    expect(src).toContain('const aiStartOpen = ref(true);');
    expect(src).toContain('v-if="lead === \'ai\' && aiStartOpen"');
  });

  it('AI 起始卡与空态标题互斥，不重复说同一件事', () => {
    expect(src).toContain('v-if="!(lead === \'ai\' && aiStartOpen)"');
  });

  it('空态提供三步真实引导与项目目录绑定入口', () => {
    expect(src).toContain('class="cp-start-steps"');
    expect(src).toContain('说清成片目标');
    expect(src).toContain('绑定目录并导入素材');
    expect(src).toContain('剪辑台微调与导出');
    expect(src).toContain('class="cp-start-dir"');
    expect(src).toContain('@click="spaceDirPicker = true"');
  });
});
