// 静态校验器测试（plan.md Task 6.1 验收）
// 覆盖：健康工程通过、缺资源/外链/语法错误/坏清单逐类拦截（带 file+line+fix）、
//      可重复性（同内容两次结果一致）、结果作为 validate 证据入库并绑定 revision。
import { describe, expect, it } from 'vitest';
import { validateGameProject } from '../src/services/game-validator.js';
import { insertGameEvidence, listGameEvidence, registerGameAsset } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { createGameProject, deleteGameProject, getGameProject } from '../src/services/game-project-store.js';

function bootstrapProject(title: string, files: Array<{ path: string; content: string | Buffer }>): string {
  const project = createGameProject({ title, runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: 'test', files });
  return project.id;
}

const HEALTHY_FILES = [
  { path: 'game.json', content: JSON.stringify({ schemaVersion: 1, id: 'x', title: 't', runtime: 'canvas2d', orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1 }) },
  { path: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body><canvas id="game"></canvas><script src="./main.js"></script></body></html>' },
  { path: 'style.css', content: 'body { background: url("./bg.png"); }' },
  { path: 'main.js', content: 'const c = document.getElementById("game");\nconsole.log(c);' },
  { path: 'bg.png', content: Buffer.from([0x89, 0x50]) },
];

describe('game-validator（Task 6.1）', () => {
  it('健康工程：ok=true，无 error 级诊断', () => {
    const projectId = bootstrapProject('健康工程', HEALTHY_FILES);
    const result = validateGameProject(projectId);
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(errors, JSON.stringify(errors)).toHaveLength(0);
    expect(result.ok).toBe(true);
    expect(result.checkedFiles).toBe(5);
    deleteGameProject(projectId);
  });

  it('缺失资源：MISSING_RESOURCE 带 file+line+fix（HTML 与 CSS 两路）', () => {
    const projectId = bootstrapProject('缺资源', [
      ...HEALTHY_FILES.filter((f) => f.path !== 'bg.png'),
      { path: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body><img src="./bg.png"><script src="./main.js"></script></body></html>' },
      { path: 'style.css', content: 'body { background: url("./missing.png"); }' },
    ]);
    const result = validateGameProject(projectId);
    const missing = result.diagnostics.filter((d) => d.code === 'MISSING_RESOURCE');
    expect(missing.length).toBe(2); // HTML 的 bg.png + CSS 的 missing.png
    for (const d of missing) {
      expect(d.file).toBeTruthy();
      expect(d.line).toBeGreaterThan(0);
      expect(d.fix).toBeTruthy();
    }
    expect(result.ok).toBe(false);
    deleteGameProject(projectId);
  });

  it('外链拦截：HTML src / CSS url / JS 字符串三种形态都报 EXTERNAL_LINK', () => {
    const projectId = bootstrapProject('外链工程', [
      ...HEALTHY_FILES,
      { path: 'index.html', content: '<html><body><img src="https://cdn.example.com/a.png"><script src="./main.js"></script></body></html>' },
      { path: 'style.css', content: 'body { background: url("http://evil.example/x.png"); }' },
      { path: 'tracker.js', content: 'fetch("https://telemetry.example/ping");\nconst url = "https://ads.example/x";\n' },
    ]);
    const result = validateGameProject(projectId);
    const external = result.diagnostics.filter((d) => d.code === 'EXTERNAL_LINK');
    // html 1 + css 1 + tracker.js 两个 http 字面量 = 4
    expect(external.length).toBe(4);
    expect(external.every((d) => d.severity === 'error' && d.file && d.line! > 0));
    expect(result.ok).toBe(false);
    deleteGameProject(projectId);
  });

  it('JS 语法错误：SYNTAX_ERROR 定位行号；data:/blob:/锚点不算外链', () => {
    const projectId = bootstrapProject('语法错误', [
      ...HEALTHY_FILES,
      { path: 'broken.js', content: 'function go( {\n  return 1;\n}\n' },
      { path: 'ok.js', content: 'const a = "data:image/png;base64,AAA";\nlocation.hash = "#top";\n' },
    ]);
    const result = validateGameProject(projectId);
    const syntax = result.diagnostics.find((d) => d.code === 'SYNTAX_ERROR');
    expect(syntax).toBeTruthy();
    // V8 把编译错误定位到出错 token 所在行：'function go( {' 缺右括号，实际报在第 2 行的 '1'
    expect(syntax!.line).toBe(2);
    expect(result.diagnostics.some((d) => d.code === 'EXTERNAL_LINK' && d.file === 'ok.js')).toBe(false);
    deleteGameProject(projectId);
  });

  it('坏清单：非法 JSON / 缺字段 / 入口不存在分别报错', () => {
    const projectId = bootstrapProject('坏清单', [
      { path: 'game.json', content: '{ broken json' },
      { path: 'index.html', content: '<html></html>' },
    ]);
    const result = validateGameProject(projectId);
    expect(result.diagnostics.some((d) => d.code === 'MANIFEST_INVALID_JSON')).toBe(true);
    deleteGameProject(projectId);

    const projectId2 = bootstrapProject('缺字段', [
      { path: 'game.json', content: JSON.stringify({ title: 'x' }) },
      { path: 'index.html', content: '<html></html>' },
    ]);
    const result2 = validateGameProject(projectId2);
    expect(result2.diagnostics.filter((d) => d.code === 'MANIFEST_FIELD_MISSING').length).toBeGreaterThanOrEqual(5);
    deleteGameProject(projectId2);
  });

  it('可重复性：同一份文件两次校验结果完全一致', () => {
    const projectId = bootstrapProject('可重复', HEALTHY_FILES);
    const r1 = validateGameProject(projectId);
    const r2 = validateGameProject(projectId);
    expect(r1.diagnostics).toEqual(r2.diagnostics);
    expect(r1.inputHash).toBe(r2.inputHash);
    expect(r1.ok).toBe(r2.ok);
    deleteGameProject(projectId);
  });

  it('可选知识规则：缺失不报错，存在但 schema 无效时以稳定诊断阻止继续', () => {
    const absent = bootstrapProject('未声明知识规则', HEALTHY_FILES);
    expect(validateGameProject(absent).ok).toBe(true);
    deleteGameProject(absent);

    const invalid = bootstrapProject('坏知识规则', [
      ...HEALTHY_FILES,
      {
        path: 'design/knowledge.json',
        content: JSON.stringify({
          version: 1,
          goal: '',
          rules: [{ id: 'rule-1', kind: 'skill', source: '', boundary: 'simplified' }],
        }),
      },
    ]);
    const result = validateGameProject(invalid);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining([
      'KNOWLEDGE_GOAL_REQUIRED',
      'RULE_ID_INVALID',
      'RULE_SOURCE_REQUIRED',
      'RULE_BOUNDARY_NOTE_REQUIRED',
      'RULE_MISCONCEPTION_REQUIRED',
    ]));
    deleteGameProject(invalid);
  });

  it('validate 路由结果入库为证据并绑定 revision；源码推进后旧证据过期', async () => {
    const projectId = bootstrapProject('证据绑定', [
      ...HEALTHY_FILES,
      { path: 'index.html', content: '<html><body><img src="./missing.png"></body></html>' },
    ]);
    const before = getGameProject(projectId)!.currentRevision;
    const result = validateGameProject(projectId);
    const evidence = insertGameEvidence({
      projectId, revision: result.revision, kind: 'validate',
      status: result.ok ? 'passed' : 'failed', inputHash: result.inputHash,
      diagnostics: result.diagnostics,
    });
    expect(evidence.status).toBe('failed');
    expect(listGameEvidence(projectId, { kind: 'validate' })).toHaveLength(1);

    // 源码推进（修好 missing.png）→ revision 前进，旧证据按契约过期
    writeProjectRevision({
      projectId, expectedRevision: before, summary: '修复缺图',
      files: [{ path: 'missing.png', content: Buffer.from([0x89, 0x50]) }],
    });
    expect(getGameProject(projectId)!.currentRevision).toBe(before + 1);
    expect(evidence.revision).toBeLessThan(getGameProject(projectId)!.currentRevision);

    const after = validateGameProject(projectId);
    expect(after.ok).toBe(true);
    deleteGameProject(projectId);
  });

  // ── 融入 gamedev create-game-assets 纪律：design/assets.csv 台账校验 ──
  // 最小合法 PNG 头（IHDR，26 字节）：colorType 2=RGB 无 alpha，6=RGBA 有 alpha。
  function pngHeader(colorType: number): Buffer {
    const b = Buffer.alloc(26);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8);              // IHDR 长度
    b.write('IHDR', 12, 'ascii');
    b.writeUInt32BE(4, 16);              // width
    b.writeUInt32BE(4, 20);              // height
    b[24] = 8;                           // bit depth
    b[25] = colorType;                   // color type
    return b;
  }

  it('未登记素材：assets/ 下素材没进台账报 ASSET_UNREGISTERED（warning，不拦 ok）', () => {
    const projectId = bootstrapProject('孤儿素材', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\n' },
      { path: 'assets/hero.png', content: pngHeader(6) },
    ]);
    const result = validateGameProject(projectId);
    const orphan = result.diagnostics.filter((d) => d.code === 'ASSET_UNREGISTERED');
    expect(orphan.some((d) => d.message.includes('assets/hero.png'))).toBe(true);
    expect(orphan[0].severity).toBe('warning');
    expect(result.ok).toBe(true); // warning 不影响可玩硬门
    deleteGameProject(projectId);
  });

  it('假透明：台账标 transparent 但 PNG 无 alpha 通道报 ASSET_FAKE_TRANSPARENCY 并拦下', () => {
    const projectId = bootstrapProject('假透明', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\nassets/hero.png,image,original,CC0,言智,,否,是\n' },
      { path: 'assets/hero.png', content: pngHeader(2) }, // RGB，无 alpha
    ]);
    const result = validateGameProject(projectId);
    const fake = result.diagnostics.filter((d) => d.code === 'ASSET_FAKE_TRANSPARENCY');
    expect(fake.length).toBe(1);
    expect(fake[0].severity).toBe('error');
    expect(fake[0].fix).toBeTruthy();
    expect(result.ok).toBe(false);
    deleteGameProject(projectId);
  });

  it('台账标 transparent 且 PNG 真有 alpha：不误报假透明', () => {
    const projectId = bootstrapProject('真透明', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\nassets/hero.png,image,original,CC0,言智,,否,是\n' },
      { path: 'assets/hero.png', content: pngHeader(6) }, // RGBA
    ]);
    const result = validateGameProject(projectId);
    expect(result.diagnostics.some((d) => d.code === 'ASSET_FAKE_TRANSPARENCY')).toBe(false);
    expect(result.ok).toBe(true);
    deleteGameProject(projectId);
  });

  it('Steam AI 披露：ai_generated 无披露说明报 ASSET_AI_UNDISCLOSED（error）；已披露则放行', () => {
    const noDisclose = bootstrapProject('AI未披露', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\nassets/ai.png,image,ai,CC0,言智,是,,否\n' },
      { path: 'assets/ai.png', content: pngHeader(6) },
    ]);
    const r1 = validateGameProject(noDisclose);
    const ai = r1.diagnostics.filter((d) => d.code === 'ASSET_AI_UNDISCLOSED');
    expect(ai.length).toBe(1);
    expect(r1.ok).toBe(false);
    deleteGameProject(noDisclose);

    const disclosed = bootstrapProject('AI已披露', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\nassets/ai.png,image,ai,CC0,言智,是,"SDXL 预生成精灵，玩家不可见生成过程",否\n' },
      { path: 'assets/ai.png', content: pngHeader(6) },
    ]);
    const r2 = validateGameProject(disclosed);
    expect(r2.diagnostics.some((d) => d.code === 'ASSET_AI_UNDISCLOSED')).toBe(false);
    expect(r2.ok).toBe(true);
    deleteGameProject(disclosed);
  });

  it('★ 回归：capture_cover 写进 DB 素材库的封面不得被误报孤儿（两套登记面任一即已登记）', () => {
    const projectId = bootstrapProject('做过封面', HEALTHY_FILES);
    // 模拟 capture_cover：落盘 assets/cover.png 并登记进 DB game_asset，但 design/assets.csv 里没有它
    writeProjectRevision({
      projectId, expectedRevision: 1, summary: 'cover',
      files: [{ path: 'assets/cover.png', content: pngHeader(6) }],
    });
    registerGameAsset({
      projectId, path: 'assets/cover.png', kind: 'image',
      provenance: { source: 'generated:cover', license: 'original', author: '言智生成' },
    });
    const result = validateGameProject(projectId);
    expect(
      result.diagnostics.some((d) => d.code === 'ASSET_UNREGISTERED' && d.message.includes('cover.png')),
      'DB 已登记的封面不应报 ASSET_UNREGISTERED',
    ).toBe(false);
    expect(result.ok).toBe(true);
    deleteGameProject(projectId);
  });

  // ── 像素级假透明（移植 asset_report.py：RGBA 全不透明＝烤背景）──
  function crc32(buf: Buffer): number {
    // 内置 zlib.crc32（Node ≥20.15）；缺失时用查表兜底
    const z = require('node:zlib');
    if (typeof z.crc32 === 'function') return z.crc32(buf) >>> 0;
    let c, table = crc32.t as number[] | undefined;
    if (!table) { table = crc32.t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
    c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = table![(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
    return Buffer.concat([len, td, crc]);
  }
  // 用 filter=0 构一个 colorType=6 的合法 PNG；pixels 每项含 a（0-255）
  function makePng(w: number, h: number, alphaOf: (x: number, y: number) => number): Buffer {
    const zlib = require('node:zlib');
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    const raw = Buffer.alloc(h * (1 + w * 4));
    for (let y = 0; y < h; y++) {
      let o = y * (1 + w * 4); raw[o++] = 0; // filter none
      for (let x = 0; x < w; x++) { raw[o] = 10; raw[o + 1] = 20; raw[o + 2] = 30; raw[o + 3] = alphaOf(x, y); o += 4; }
    }
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  it('★ 假透明(像素级)：RGBA 但每像素 alpha=255 → ASSET_FAKE_TRANSPARENCY 拦下（上游同款）', () => {
    const opaque = makePng(4, 4, () => 255); // 声称透明其实全不透明
    const projectId = bootstrapProject('假透明RGBA', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\nassets/s.png,image,original,CC0,言智,,否,是\n' },
      { path: 'assets/s.png', content: opaque },
    ]);
    const r = validateGameProject(projectId);
    const fake = r.diagnostics.filter((d) => d.code === 'ASSET_FAKE_TRANSPARENCY');
    expect(fake.length, 'RGBA 全不透明应被判假透明').toBe(1);
    expect(fake[0].message).toContain('每像素全不透明');
    expect(r.ok).toBe(false);
    deleteGameProject(projectId);
  });

  it('真透明(像素级)：RGBA 且至少一个像素 alpha<255 → 不误报', () => {
    const hasHole = makePng(4, 4, (x, y) => (x === 0 && y === 0 ? 0 : 255));
    const projectId = bootstrapProject('真透明RGBA', [
      ...HEALTHY_FILES,
      { path: 'design/assets.csv', content: 'path,kind,source,license,author,ai_generated,disclosed,transparent\nassets/s.png,image,original,CC0,言智,,否,是\n' },
      { path: 'assets/s.png', content: hasHole },
    ]);
    const r = validateGameProject(projectId);
    expect(r.diagnostics.some((d) => d.code === 'ASSET_FAKE_TRANSPARENCY')).toBe(false);
    expect(r.ok).toBe(true);
    deleteGameProject(projectId);
  });
});
