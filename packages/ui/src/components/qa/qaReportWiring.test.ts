import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve(__dirname);
const performance = readFileSync(resolve(dir, 'QaPerformancePanel.vue'), 'utf8');
const security = readFileSync(resolve(dir, 'QaSecurityPanel.vue'), 'utf8');
const preview = readFileSync(resolve(dir, 'QaReportPreview.vue'), 'utf8');

describe('测试模式 · 用例导入与正式报告 UI 接线', () => {
  it('性能面板接入用例/结果导入、用例库、阈值与正式报告', () => {
    expect(performance).toContain('/plugin/qa-mode/performance/cases/import');
    expect(performance).toContain('/plugin/qa-mode/performance/cases');
    expect(performance).toContain('/plugin/qa-mode/performance/report');
    expect(performance).toContain('/plugin/qa-mode/report/templates');
    expect(performance).toContain('QaReportPreview');
    expect(performance).toContain('thresholds.p95Ms');
    expect(performance).toContain('thresholds.errorRatePct');
    expect(performance).toContain('thresholds.minRps');
    expect(performance).toContain('environmentNote');
    expect(performance).toContain('reportRunIds');
  });

  it('安全面板接入正式报告与空白模板预览', () => {
    expect(security).toContain("format: 'formal'");
    expect(security).toContain("format: 'template'");
    expect(security).toContain('QaReportPreview');
    expect(security).toContain('正式报告');
    expect(security).toContain('报告模板');
  });

  it('报告预览组件提供复制与 .md 下载且不引入新依赖', () => {
    expect(preview).toContain('navigator.clipboard.writeText');
    expect(preview).toContain("type: 'text/markdown;charset=utf-8'");
    expect(preview).toContain('.md');
    expect(preview).not.toContain('marked');
    expect(preview).not.toContain('markdown-it');
  });
});
