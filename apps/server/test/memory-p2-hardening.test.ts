import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

describe('P2 记忆治理守门', () => {
  it('正式记忆和空间记忆写入都经过敏感分类器', () => {
    const memory = read('apps/server/src/services/memory-service.ts');
    const space = read('apps/server/src/services/space-memory.ts');
    expect(memory).toContain('classifySensitiveMemoryContent');
    expect(space).toContain('classifySensitiveMemoryContent');
  });

  it('变更记录具备分类、关键词、时间筛选与分页控件', () => {
    const history = read('packages/ui/src/components/memory/MemoryHistoryPanel.vue');
    expect(history).toContain('actorFilter');
    expect(history).toContain('timeFilter');
    expect(history).toContain('decisionPage');
    expect(history).toContain('el-pagination');
    expect(history).toContain('@keyup.enter="applyFilters"');
  });

  it('移动详情具备 dialog 语义、焦点锁定、ESC 和返回手势处理', () => {
    const review = read('packages/ui/src/components/memory/MemoryReviewPanel.vue');
    expect(review).toContain('aria-modal');
    expect(review).toContain('handleDetailKeydown');
    expect(review).toContain("event.key === 'Escape'");
    expect(review).toContain("addEventListener('popstate'");
    expect(review).toContain('closeMobileDetail');
    expect(review).toContain('detailFocusables');
  });
});
