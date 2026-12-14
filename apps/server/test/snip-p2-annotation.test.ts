import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图标注升级 P2-2 防回归测试（对标 PixPin，2026-12-14）。
 *
 * 此前标注是「一次性、写死」的：线宽固定 3px、字号固定 16px、只有撤销没有重做、
 * 没有序号/荧光笔/聚光灯。PixPin 的标注是「活对象」，这些是留存力的一部分。
 *
 * 框选页是纯脚本、无法 import，沿用本仓做法对**不变量**做源码断言钉住。
 */

const REPO_ROOT = path.resolve(__dirname, '../../..');
const pageSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/desktop/snip-overlay.js'), 'utf8');

describe('P2-2 标注工具扩展', () => {
  it('工具条新增序号 / 荧光笔 / 聚光灯三件工具', () => {
    expect(pageSrc).toMatch(/'rect', 'ellipse', 'arrow', 'pen', 'highlight', 'mosaic', 'spotlight', 'number', 'text'/);
    expect(pageSrc).toContain("'序号'");
    expect(pageSrc).toContain("'荧光笔'");
    expect(pageSrc).toContain("'聚光灯'");
  });

  it('三种新工具都有图标定义', () => {
    expect(pageSrc).toMatch(/number:\s+'<circle/);
    expect(pageSrc).toMatch(/highlight:\s+'<path/);
    expect(pageSrc).toMatch(/spotlight:\s+'<rect/);
  });

  it('renderOp 能画 highlight / number / spotlight', () => {
    expect(pageSrc).toMatch(/op\.type === 'pen' \|\| op\.type === 'highlight'/);
    expect(pageSrc).toContain("op.type === 'number'");
    expect(pageSrc).toContain("op.type === 'spotlight'");
    // 聚光灯 = 压暗 + destination-out 挖洞，且用超大矩形覆盖（合成层有 translate 偏移）
    expect(pageSrc).toContain("ctx.globalCompositeOperation = 'destination-out'");
    expect(pageSrc).toMatch(/ctx\.fillRect\(-1e6, -1e6, 2e6, 2e6\)/);
    // 荧光笔半透明
    expect(pageSrc).toMatch(/if \(op\.type === 'highlight'\) ctx\.globalAlpha = 0\.4/);
    // 序号画数字
    expect(pageSrc).toContain('ctx.fillText(String(op.n || 1)');
  });
});

describe('P2-2 线宽 / 字号可调（每条 op 自带 lw / fs）', () => {
  it('有 WIDTHS 档位与循环切换', () => {
    expect(pageSrc).toMatch(/var WIDTHS = \[2, 3, 6\];/);
    expect(pageSrc).toMatch(/widthIdx = \(widthIdx \+ 1\) % WIDTHS\.length/);
    expect(pageSrc).toMatch(/function curLw\(\) \{ return WIDTHS\[widthIdx\]/);
  });

  it('线宽写进 op.lw，renderOp 用 op.lw 而非写死 3', () => {
    expect(pageSrc).toMatch(/ctx\.lineWidth = \(op\.lw \|\| 3\) \* r/);
    // 旧口径「lineWidth = 3 * r」（不带 op.lw）彻底消失
    expect(pageSrc).not.toMatch(/ctx\.lineWidth = 3 \* r;/);
    expect(pageSrc).toMatch(/annotate = \{ type: tool,.*lw: tool === 'highlight' \? curLw\(\) \* 2 : curLw\(\) \}/);
  });

  it('文字字号按宽度档写入 op.fs，renderOp 用 op.fs', () => {
    expect(pageSrc).toMatch(/fs: fsMap\[widthIdx\]/);
    expect(pageSrc).toMatch(/var fs = op\.fs \|\| 16;/);
    expect(pageSrc).toMatch(/ctx\.font = '500 ' \+ Math\.round\(fs \* r\)/);
  });

  it('序号工具单击落点并自动递增', () => {
    expect(pageSrc).toMatch(/numberSeq\+\+;/);
    expect(pageSrc).toMatch(/pushOp\(\{ type: 'number',.*n: numberSeq/);
  });
});

describe('P2-2 重做（redo）', () => {
  it('有 redoStack / doRedo / 工具条按钮', () => {
    expect(pageSrc).toContain('var redoStack = [];');
    expect(pageSrc).toMatch(/function doRedo\(\) \{/);
    expect(pageSrc).toMatch(/btn\('redo', '重做 \(Ctrl\+Y\)'\)/);
    expect(pageSrc).toMatch(/t\.dataset\.cmd === 'redo'/);
  });

  it('撤销把 op 压入 redoStack；新标注 pushOp 清空 redoStack', () => {
    expect(pageSrc).toMatch(/var op = ops\.pop\(\);[\s\S]{0,160}redoStack\.push\(op\)/);
    expect(pageSrc).toMatch(/function pushOp\(op\) \{[\s\S]{0,120}redoStack\.length = 0;/);
    // 标注落栈一律走 pushOp，不再裸 ops.push（文字/序号/形状）
    expect(pageSrc).toMatch(/if \(!zeroShape\) pushOp\(annotate\)/);
  });

  it('序号撤销会回退计数，重做再加回', () => {
    expect(pageSrc).toMatch(/if \(op && op\.type === 'number' && numberSeq > 0\) numberSeq--/);
    expect(pageSrc).toMatch(/if \(op && op\.type === 'number'\) numberSeq\+\+/);
  });

  it('键盘 Ctrl+Z 撤销 / Ctrl+Y|Ctrl+Shift+Z 重做', () => {
    expect(pageSrc).toMatch(/k === 'z'[\s\S]{0,60}e\.shiftKey\) doRedo\(\); else doUndo\(\)/);
    expect(pageSrc).toMatch(/k === 'y'[\s\S]{0,40}doRedo\(\)/);
  });

  it('会话重置清空重做栈与序号计数（但保留 P0-6 的 ops=[];batches=[] 断言子串）', () => {
    expect(pageSrc).toMatch(/ops = \[\]; batches = \[\]; redoStack\.length = 0; numberSeq = 0;/);
  });
});
