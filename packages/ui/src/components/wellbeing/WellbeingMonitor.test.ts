import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./WellbeingMonitor.vue', import.meta.url)), 'utf8');

describe('WellbeingMonitor 提醒浮层位置', () => {
  it('天气与休息提醒固定在右下角，避开标题栏和窗口控制按钮', () => {
    expect(source).toContain("const NOTIFICATION_POSITION = 'bottom-right' as const");
    expect(source).toContain('const NOTIFICATION_OFFSET = 20');
    expect(source).toContain('position: NOTIFICATION_POSITION');
    expect(source).toContain('offset: NOTIFICATION_OFFSET');
    expect(source).not.toContain("position: 'top-right'");
    expect(source).toContain('.yz-wellbeing-notice.right');
    expect(source).toContain('right: 20px');
  });

  it('移动端保留 12px 安全边距，不贴视口边缘', () => {
    expect(source).toContain('width: calc(100vw - 24px) !important');
    expect(source).toContain('right: 12px');
  });
});
