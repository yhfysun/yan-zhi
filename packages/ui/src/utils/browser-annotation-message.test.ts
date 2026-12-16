import { describe, expect, it } from 'vitest';
import type { BrowserAnnotation } from '@yan-zhi/shared';
import { formatAnnotationBlock } from './browser-annotation-message';

function anno(over: Partial<BrowserAnnotation> = {}): BrowserAnnotation {
  return {
    id: 'a1',
    type: 'element',
    label: 'button「立即升级」',
    selector: 'div.pricing > div:nth-of-type(2) > button.cta',
    componentFile: 'packages/ui/src/components/PricingCard.vue',
    componentName: 'PricingCard',
    rect: { x: 10, y: 20, w: 120, h: 32 },
    comment: '窄屏下溢出卡片',
    pageUrl: 'http://localhost:5173/pricing',
    createdAt: 1,
    ...over,
  };
}

describe('formatAnnotationBlock', () => {
  it('没有批注时返回空串（不产生空消息块）', () => {
    expect(formatAnnotationBlock([])).toBe('');
  });

  it('元素批注带组件路径与选择器', () => {
    const text = formatAnnotationBlock([anno()]);
    expect(text).toContain('浏览器批注（1 条');
    expect(text).toContain('http://localhost:5173/pricing');
    expect(text).toContain('[1] button「立即升级」');
    expect(text).toContain('组件：packages/ui/src/components/PricingCard.vue');
    expect(text).toContain('选择器：div.pricing > div:nth-of-type(2) > button.cta');
    expect(text).toContain('评论：窄屏下溢出卡片');
  });

  it('生产构建拿不到组件路径时整行省略，不留空字段', () => {
    const text = formatAnnotationBlock([anno({ componentFile: undefined, componentName: undefined })]);
    expect(text).not.toContain('组件：');
    // 选择器仍在，模型照样能定位
    expect(text).toContain('选择器：');
  });

  it('区域框选按尺寸与坐标描述（拿不到 DOM 目标）', () => {
    const text = formatAnnotationBlock([anno({
      type: 'region',
      label: '区域框选',
      selector: undefined,
      componentFile: undefined,
      rect: { x: 62, y: 367, w: 566, h: 111 },
    })]);
    expect(text).toContain('[1] 区域框选 566×111 @ (62, 367)');
    expect(text).not.toContain('选择器：');
  });

  it('文字批注带引用、偏移和上下文', () => {
    const text = formatAnnotationBlock([anno({
      type: 'text',
      label: '文本「位置、速度与加速度」',
      selector: 'article.physics > p:nth-of-type(2)',
      anchor: {
        selector: 'article.physics > p:nth-of-type(2)',
        rect: { x: 10, y: 20, w: 120, h: 20 },
        text: {
          quote: '位置、速度与加速度',
          prefix: '本节学习',
          suffix: '三个概念。',
          start: 12,
          end: 21,
          direction: 'forward',
        },
      },
    })]);
    expect(text).toContain('[1] 文本引用「位置、速度与加速度」');
    expect(text).toContain('文本偏移：12-21 · forward');
    expect(text).toContain('上下文：本节学习[[位置、速度与加速度]]三个概念。');
  });

  it('有截图时以「已存档:」前缀写入 —— 服务端靠这个锚点挂多模态输入，措辞不能改', () => {
    const text = formatAnnotationBlock([anno()], 'C:\\shots\\annotated-1.png');
    expect(text).toContain('已存档: C:\\shots\\annotated-1.png');
    // 与 llm-task-manager 的 IMAGE_ARCHIVE_MARK_RE 对齐：紧跟空格 + 以图片扩展名结尾
    expect(/已存档:\s*([^\n）)]+\.(?:png|jpe?g|webp|gif|bmp))/i.test(text)).toBe(true);
  });

  it('没有截图时不写「已存档」行（避免指向不存在文件）', () => {
    expect(formatAnnotationBlock([anno()])).not.toContain('已存档');
  });

  it('单条裁剪图和整页图可以同时附上', () => {
    const text = formatAnnotationBlock([anno({ id: 'a1', screenshotPath: 'C:\\shots\\item-1.png' })], {
      fullPage: 'C:\\shots\\page.png',
    });
    expect(text).toContain('    已存档: C:\\shots\\item-1.png');
    expect(text).toContain('已存档: C:\\shots\\page.png');
  });

  it('多条批注按序号排列，且只出现一次页头', () => {
    const text = formatAnnotationBlock([anno({ id: 'a1' }), anno({ id: 'a2', comment: '第二条' })]);
    expect(text.match(/浏览器批注（2 条/g)?.length).toBe(1);
    expect(text).toContain('[1]');
    expect(text).toContain('[2]');
    expect(text.indexOf('[1]')).toBeLessThan(text.indexOf('[2]'));
  });
});

describe('formatAnnotationBlock · 样式微调', () => {
  it('带 styleEdits 时逐条列出「改前 → 改后」并附落源码要求', () => {
    const text = formatAnnotationBlock([anno({
      comment: '样式微调（按下方属性变更落到源码）',
      styleEdits: [
        { prop: 'color', before: 'rgb(231, 237, 246)', after: '#ff0000' },
        { prop: 'border-radius', before: '0px', after: '12px' },
      ],
    })]);
    expect(text).toContain('属性变更（改前 → 改后');
    expect(text).toContain('- color: rgb(231, 237, 246) → #ff0000');
    expect(text).toContain('- border-radius: 0px → 12px');
    expect(text).toContain('落到源码');
    expect(text).toContain('不要只改运行时 inline style');
  });

  it('没有 styleEdits 时不出现落源码要求（普通批注措辞不变）', () => {
    const text = formatAnnotationBlock([anno()]);
    expect(text).not.toContain('属性变更');
    expect(text).not.toContain('落到源码');
  });
});
