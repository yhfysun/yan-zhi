import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(resolve(__dirname, 'AiChangesReviewPanel.vue'), 'utf8');

describe('AiChangesReviewPanel 窄栏布局', () => {
  it('标题单行省略、头部单行紧凑', () => {
    expect(SRC).toContain('.rvw-head { display: flex; align-items: center; gap: 4px 6px; padding: 6px 8px; }');
    expect(SRC).not.toContain('flex-wrap: wrap');
    expect(SRC).toMatch(/\.rvw-title\s*\{[^}]*white-space:\s*nowrap/);
    expect(SRC).toMatch(/\.rvw-title\s*\{[^}]*text-overflow:\s*ellipsis/);
  });

  it('刷新/全部回退按钮纯图标，文案走 tooltip', () => {
    expect(SRC).toContain('content="刷新"');
    expect(SRC).toContain('content="全部回退"');
    expect(SRC).toContain('title="刷新"');
    expect(SRC).toContain('title="全部回退"');
    expect(SRC).not.toContain('>全部回退</el-button>');
    expect(SRC).not.toContain('>刷新</el-button>');
  });

  it('空态去大图标与常驻说明，压缩为一行', () => {
    expect(SRC).not.toContain('<el-icon :size="22"><CircleCheck /></el-icon>');
    expect(SRC).not.toContain('rvw-empty-hint');
    expect(SRC).toMatch(/\.rvw-empty\s*\{[^}]*padding:\s*12px 10px/);
  });
});
