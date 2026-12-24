import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getToolRegistry } from '@yan-zhi/core';
import { validateCodeVideoProject } from '@yan-zhi/shared';
import { hostedToolHardDenyReason } from '../src/execution-profile.js';
import {
  registerCodeVideoPreviewTool,
  CODE_VIDEO_PREVIEW_TOOL_NAME,
} from '../src/services/code-video-preview-tool.js';
import {
  renderCodeVideoPreview,
  resolveChrome,
  resolveCodeVideoPreviewMoment,
} from '../src/services/code-video-renderer.js';

const project = validateCodeVideoProject({
  schemaVersion: 1,
  name: 'preview',
  resolution: '720p',
  fps: 24,
  scenes: [
    { id: 'intro', file: 'intro.html', durationSec: 2 },
    { id: 'main', file: 'main.html', durationSec: 3 },
  ],
}).project!;

afterEach(() => {
  getToolRegistry().unregister(CODE_VIDEO_PREVIEW_TOOL_NAME);
});

describe('代码动画单帧预览', () => {
  it('按全片时间换算到对应场景和场景局部时间', () => {
    expect(resolveCodeVideoPreviewMoment(project, 0)).toMatchObject({
      sceneIndex: 0, sceneTimeSec: 0, globalTimeSec: 0,
    });
    expect(resolveCodeVideoPreviewMoment(project, 1.5).scene.id).toBe('intro');
    expect(resolveCodeVideoPreviewMoment(project, 2.25)).toMatchObject({
      sceneIndex: 1, sceneTimeSec: 0.25, globalTimeSec: 2.25,
    });
    expect(resolveCodeVideoPreviewMoment(project, 5)).toMatchObject({
      sceneIndex: 1, sceneTimeSec: 3,
    });
    expect(() => resolveCodeVideoPreviewMoment(project, 6)).toThrow(/0~5/);
  });

  it('注册为内容工具且托管网络版硬拒绝', () => {
    registerCodeVideoPreviewTool();
    expect(getToolRegistry().has(CODE_VIDEO_PREVIEW_TOOL_NAME)).toBe(true);
    expect(hostedToolHardDenyReason(CODE_VIDEO_PREVIEW_TOOL_NAME, 'hosted_network'))
      .toContain(CODE_VIDEO_PREVIEW_TOOL_NAME);
  });

  const chrome = resolveChrome({ envPath: process.env.YZ_CHROME_PATH });
  it.skipIf(!chrome.ok)('真实 Chrome 输出一张可读 PNG', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cv-preview-'));
    try {
      fs.writeFileSync(path.join(dir, 'intro.html'), `
        window.TOTAL=2; window.ready=false;
        window.renderAt=(t)=>{
          const c=document.getElementById('c'), x=c.getContext('2d');
          x.fillStyle=t>0.4?'#0f766e':'#111827'; x.fillRect(0,0,c.width,c.height);
          x.fillStyle='#fff'; x.font='72px sans-serif'; x.fillText('preview',120,200);
        };
        window.ready=true;
      `, 'utf8');
      const outFile = path.join(dir, 'frame.png');
      const result = await renderCodeVideoPreview({
        project, projectDir: dir, atSec: 0.5, outFile,
      });
      expect(result.ok, result.errors.join('；')).toBe(true);
      expect(result.moment?.scene.id).toBe('intro');
      const bytes = fs.readFileSync(outFile);
      expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(bytes.length).toBeGreaterThan(1000);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
