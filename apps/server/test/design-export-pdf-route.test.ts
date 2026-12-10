import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import designFloorplanRoutes from '../src/routes/design-floorplans.js';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api/design/floorplans', designFloorplanRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('POST /api/design/floorplans/export-pdf', () => {
  it('空 html → 400 DRAWING_HTML_REQUIRED', async () => {
    const res = await fetch(`${baseUrl}/api/design/floorplans/export-pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ html: '   ' }),
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe('DRAWING_HTML_REQUIRED');
  });

  it('合法 html → 200 application/pdf 真实字节', async () => {
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"></head>'
      + '<body><h1>云栖-图集</h1><div class="sheet-frame">A3</div></body></html>';
    const res = await fetch(`${baseUrl}/api/design/floorplans/export-pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ html, filename: 'yunqi' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('yunqi.pdf');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1000);
  }, 90_000);
});
