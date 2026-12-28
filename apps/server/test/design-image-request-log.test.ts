import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  logs: [] as unknown[][],
  assets: [] as unknown[][],
}));

vi.mock('../src/db.js', () => ({
  dataDir: '/tmp/yz-test-data',
  db: {
    prepare(sql: string) {
      if (sql.includes('INSERT INTO design_image_request_log')) {
        return {
          run(...params: unknown[]) {
            state.logs.push(params);
            return { changes: 1 };
          },
        };
      }
      if (sql.includes('INSERT INTO design_image_request_asset')) {
        return {
          run(...params: unknown[]) {
            state.assets.push(params);
            return { changes: 1 };
          },
        };
      }
      throw new Error(`unexpected SQL: ${sql}`);
    },
    transaction(fn: () => void) {
      return () => fn();
    },
  },
}));

import { recordDesignImageRequest } from '../src/services/design-image-request-log.js';

const IMAGE_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const PNG_DATA_URL = `data:image/png;base64,${IMAGE_BYTES.toString('base64')}`;

beforeEach(() => {
  state.logs.length = 0;
  state.assets.length = 0;
});

describe('recordDesignImageRequest', () => {
  it('原样保存发给模型的参考图字节、文字和请求参数', () => {
    recordDesignImageRequest({
      userId: 'user-1',
      route: '/api/design/ai-render',
      taskType: 'image-to-image',
      prompt: '完整提示词',
      status: 'success',
      httpStatus: 200,
      referenceCount: 1,
      referenceBytes: IMAGE_BYTES.length,
      referenceImages: [PNG_DATA_URL],
      requestParams: { size: '1024x1024', expressionKind: 'render-3d', empty: '' },
      durationMs: 123,
      resultUrl: '/api/generated/images/out.png',
    });

    expect(state.logs).toHaveLength(1);
    const log = state.logs[0];
    expect(log[6]).toBe('完整提示词');
    expect(log[14]).toBe(1);
    expect(log[15]).toBe(IMAGE_BYTES.length);
    expect(JSON.parse(String(log[16]))).toEqual({
      size: '1024x1024',
      expressionKind: 'render-3d',
    });

    expect(state.assets).toHaveLength(1);
    const asset = state.assets[0];
    expect(asset[0]).toBe(log[0]);
    expect(asset[1]).toBe(0);
    expect(asset[2]).toBe('image/png');
    expect(asset[3]).toBe(IMAGE_BYTES.length);
    expect(asset[4]).toBe(createHash('sha256').update(IMAGE_BYTES).digest('hex'));
    expect(Buffer.from(asset[5] as Buffer)).toEqual(IMAGE_BYTES);
  });

  it('无效图片输入不影响请求日志落库', () => {
    recordDesignImageRequest({
      userId: 'user-1',
      route: '/api/design/prompt-image/generate',
      taskType: 'image-to-image',
      prompt: '文字仍保留',
      status: 'failed',
      httpStatus: 400,
      referenceCount: 1,
      referenceImages: ['not-a-data-url'],
      requestParams: { size: '1024x1024' },
    });

    expect(state.logs).toHaveLength(1);
    expect(state.logs[0][6]).toBe('文字仍保留');
    expect(state.assets).toHaveLength(0);
  });
});
