/**
 * 轨迹态输入框折叠（compact）源码契约测试（2026-12-13）。
 *
 * ChatInputArea 3500+ 行、依赖 useChat/stores/大量子组件，挂载测极脆且慢；这里用源码契约
 * 钉住折叠的关键不变量——都是"看起来能用其实没接上"那一类：prop 要有、一行高度要真按
 * compact 切、聚焦要展开、失焦且空要再收起、每次进轨迹要从一行起步。桌面普通对话态
 * props.compact 恒 falsy，这些分支都不触发 → 对既有行为零影响，也在契约里钉死。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = readFileSync(resolve(__dirname, 'ChatInputArea.vue'), 'utf8');

describe('ChatInputArea · 轨迹态输入折叠', () => {
  it('暴露可选 compact prop（仅轨迹态由父组件传 true）', () => {
    expect(SRC).toMatch(/compact\?:\s*boolean/);
  });

  it('有统一折叠判定：collapsedOneLine 覆盖「移动未展开」或「轨迹未展开」两条，桌面普通态两者皆假', () => {
    expect(SRC).toMatch(/const collapsedOneLine = computed\(/);
    expect(SRC).toMatch(/isMobileShell\.value && !mobileExpanded\.value/);
    expect(SRC).toMatch(/!!props\.compact && !compactExpanded\.value/);
    // textarea 的一行类改用统一判定（而非写死 isMobileShell）
    expect(SRC).toMatch(/'is-collapsed':\s*collapsedOneLine/);
  });

  it('autosize：轨迹收起态压到 1 行、展开回 3–6；桌面非移动非轨迹 2026-12-15 起压到 2 行', () => {
    expect(SRC).toMatch(/if \(props\.compact\) return compactExpanded\.value \? \{ minRows: 3, maxRows: 6 \} : \{ minRows: 1, maxRows: 1 \};/);
    // 桌面默认 3→2 行（用户「还能再矮点」）；placeholder 至少占 2 行，2 行是最矮稳态
    expect(SRC).toMatch(/return \{ minRows: 2, maxRows: 6 \};/);
    expect(SRC).not.toMatch(/return \{ minRows: 3, maxRows: 6 \};/);
  });

  it('聚焦即展开、失焦且空则再收起（复用同一套「点在区外才收」的可靠判定，门从 isMobileShell 放宽到 collapsible）', () => {
    expect(SRC).toMatch(/if \(props\.compact\) compactExpanded\.value = true;/);
    expect(SRC).toMatch(/if \(props\.compact\) compactExpanded\.value = false;/);
    expect(SRC).toMatch(/if \(!collapsible\.value\) return;/);
  });

  it('每次进入轨迹态强制从一行起步（watch compact→true 复位展开标志）', () => {
    expect(SRC).toMatch(/watch\(\(\) => props\.compact, \(v\) => \{ if \(v\) compactExpanded\.value = false; \}\)/);
  });
});
