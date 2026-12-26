import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'ShopBrandKit.vue'), 'utf8');
const mobile = source.slice(source.lastIndexOf('@media (max-width: 680px)'));

describe('BrandKit 移动端紧凑表单', () => {
  it('下拉和数字字段按语义双列排列，不再全部单列堆叠', () => {
    expect(mobile).toContain('.brand-performance-form { grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(mobile).toContain('.brand-content-asset-form { grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(mobile).toContain('.brand-review-form { grid-template-columns: minmax(0, 1fr) 108px;');
    expect(mobile).toContain('.brand-csv-controls { grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(mobile).toContain('.brand-task-form { grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(mobile).not.toContain('.brand-performance-form,\n  .brand-content-asset-form');
  });

  it('长文本和主要操作跨两列，短字段保持可并排', () => {
    expect(source).toContain('v-model="perfForm.note" class="brand-mobile-wide"');
    expect(source).toContain('v-model="contentAssetForm.title" class="brand-mobile-wide"');
    expect(source).toContain('v-model="taskForm.brief" class="brand-mobile-wide"');
    expect(source).toContain('v-model="reviewForm.snapshotIds"');
    expect(mobile).toContain('.brand-review-form > :nth-child(n+4):nth-child(-n+6) { grid-column: 1 / -1; }');
  });
});
