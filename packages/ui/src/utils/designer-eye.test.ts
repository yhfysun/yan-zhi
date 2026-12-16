// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDesignerEyeSnapshot,
  buildSelfEvolutionPrompt,
  isSensitiveDesignerEyeTarget,
} from './designer-eye';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('designer-eye snapshot', () => {
  it('采集稳定锚点、可见文字与可读选择器', () => {
    document.body.innerHTML = '<button data-yz-annotate-id="learning-v2-lesson" data-yz-annotate-label="沉浸学习台" aria-label="打开课程">打开课程</button>';
    const el = document.querySelector('button')!;
    const snapshot = buildDesignerEyeSnapshot(el);
    expect(snapshot.element.tag).toBe('button');
    expect(snapshot.element.text).toBe('打开课程');
    expect(snapshot.element.selector).toContain('data-yz-annotate-id="learning-v2-lesson"');
    expect(snapshot.signals).toContainEqual({ kind: 'dataYzAnnotateId', value: 'learning-v2-lesson' });
    expect(snapshot.signals).toContainEqual({ kind: 'text', value: '打开课程' });
  });

  it('密码框不采集可见文字和 name', () => {
    document.body.innerHTML = '<input type="password" name="password" placeholder="请输入密码" value="secret-value">';
    const el = document.querySelector('input')!;
    expect(isSensitiveDesignerEyeTarget(el)).toBe(true);
    const snapshot = buildDesignerEyeSnapshot(el);
    expect(snapshot.element.text).toBe('');
    expect(snapshot.element.attributes.name).toBeUndefined();
    expect(snapshot.signals.some((item) => item.kind === 'text')).toBe(false);
  });
});

describe('self-evolution prompt', () => {
  it('把需求、元素现场和源码候选合成可直接发送给开发助手的任务', () => {
    document.body.innerHTML = '<button data-yz-id="save-button" aria-label="保存">保存</button>';
    const snapshot = buildDesignerEyeSnapshot(document.querySelector('button')!);
    const prompt = buildSelfEvolutionPrompt({
      snapshot,
      requirement: '把按钮改成主操作样式',
      sourceRoot: 'C:/repo',
      candidates: [{
        file: 'packages/ui/src/components/Foo.vue',
        line: 12,
        score: 120,
        matched: ['dataYzId'],
        preview: '<button data-yz-id="save-button">',
        confidence: 'high',
      }],
    });
    expect(prompt).toContain('把按钮改成主操作样式');
    expect(prompt).toContain('packages/ui/src/components/Foo.vue:12');
    expect(prompt).toContain('data-yz-id="save-button"');
    expect(prompt).toContain('不要只凭视觉位置猜');
  });
});
