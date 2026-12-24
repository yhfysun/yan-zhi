import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OCR_MAX_CONCURRENCY,
  OCR_MAX_INPUT_BYTES,
  OCR_MAX_QUEUE,
  OcrInputTooLargeError,
  runOcr,
} from '../src/services/ocr.js';

describe('OCR hosted 资源保护', () => {
  it('空输入在启动 OCR 引擎前直接拒绝', async () => {
    await expect(runOcr(Buffer.alloc(0))).rejects.toThrow('OCR 输入为空');
  });

  it('超过大小上限的图片在启动 Python/ONNX 前拒绝', async () => {
    const huge = Buffer.alloc(OCR_MAX_INPUT_BYTES + 1);
    await expect(runOcr(huge)).rejects.toBeInstanceOf(OcrInputTooLargeError);
  });

  it('并发与排队上限都有合法默认值（可被 YZ_OCR_* 覆盖）', () => {
    expect(OCR_MAX_CONCURRENCY).toBeGreaterThanOrEqual(1);
    expect(OCR_MAX_QUEUE).toBeGreaterThanOrEqual(0);
    expect(OCR_MAX_INPUT_BYTES).toBeGreaterThanOrEqual(1024 * 1024);
  });

  it('小内存服务器可切低内存原生 tesseract，超时有界', () => {
    const src = readFileSync(resolve(__dirname, '../src/services/ocr.ts'), 'utf8');
    expect(src).toContain('YZ_OCR_ENGINE');
    expect(src).toContain("execFileAsync('tesseract'");
    expect(src).toContain("'--psm', '3'");
    expect(src).toContain('timeout: OCR_TIMEOUT_MS');
  });
});

describe('OCR 脚本随包与增量部署', () => {
  const ROOT = resolve(__dirname, '../../..');
  it('打包同步 python-tools 时必须带上根目录脚本 ocr_rapid.py', () => {
    const src = readFileSync(resolve(ROOT, 'scripts/build-python-runtime.mjs'), 'utf8');
    expect(src).toContain('cpSync(from, path.join(TOOLS_DIR, entry), { force: true })');
  });

  it('服务器增量部署必须把 python-scripts 一并打进发布包', () => {
    const src = readFileSync(resolve(ROOT, 'scripts/deploy-server.cjs'), 'utf8');
    expect(src).toContain("'packages', 'core', 'src', 'tool', 'builtin', 'python-scripts'");
    expect(src).toContain("'dist', 'packages', 'core', 'src', 'tool', 'builtin', 'python-scripts'");
  });
});
