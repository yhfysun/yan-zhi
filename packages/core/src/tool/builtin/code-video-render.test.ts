import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applySceneParts, extractSceneParts } from '@yan-zhi/shared';
import { CodeVideoRenderTool, buildCodeVideoRenderPlan } from './code-video-render';

describe('code_video_render · 计划与注册', () => {
  it('工具名与双模式描述正确', () => {
    const tool = new CodeVideoRenderTool();
    expect(tool.name).toBe('code_video_render');
    expect(tool.description).toContain('api_video_generate');
    expect(tool.description).toContain('互补');
    expect(tool.description).toContain('不升级 Node');
    expect(tool.inputSchema.required).toEqual(['projectJson', 'projectDir']);
  });

  it('★ 渲染计划按场景生成有序分片名', () => {
    const plan = buildCodeVideoRenderPlan({
      projectDir: '/tmp/p', projectFile: '/tmp/p/project.json', outFile: '/tmp/out.mp4',
      durationSec: 8, sceneIds: ['intro', 'main', 'end'],
    });
    expect(plan.schemaVersion).toBe(1);
    expect(plan.parts).toEqual(['part-000-intro.mp4', 'part-001-main.mp4', 'part-002-end.mp4']);
    expect(plan.durationSec).toBe(8);
    expect(plan.instruction).toContain('WebCodecs');
  });

  it('空 projectJson → 明确报错（不静默）', async () => {
    const tool = new CodeVideoRenderTool();
    const r = await tool.execute({ projectJson: '', projectDir: '/tmp' } as any, { workspaceDir: '/tmp' } as any);
    expect((r as any).isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('projectJson 不能为空');
  });

  it('非法 JSON → 明确报错', async () => {
    const tool = new CodeVideoRenderTool();
    const r = await tool.execute({ projectJson: '{bad', projectDir: '/tmp' } as any, { workspaceDir: '/tmp' } as any);
    expect((r as any).isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('解析失败');
  });

  it('★ 项目校验失败 → 拒绝（scene id 重复）', async () => {
    const bad = JSON.stringify({
      schemaVersion: 1, name: 'x', resolution: '1080p', fps: 30,
      scenes: [
        { id: 'a', file: 'a.html', durationSec: 1 },
        { id: 'a', file: 'b.html', durationSec: 1 },
      ],
    });
    const tool = new CodeVideoRenderTool();
    const r = await tool.execute({ projectJson: bad, projectDir: '/tmp' } as any, { workspaceDir: '/tmp' } as any);
    expect((r as any).isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('id 重复');
  });

  it('纯函数：extractSceneParts / applySceneParts（@@NAME@@ 占位符）', () => {
    const src = "x.fillText('@@TITLE@@',10,20);x.fillText('@@VALUE@@%',10,40);";
    expect(extractSceneParts(src)).toEqual(['TITLE', 'VALUE']);
    const out = applySceneParts(src, { TITLE: '新标题', VALUE: '42' });
    expect(out).toBe("x.fillText('新标题',10,20);x.fillText('42%',10,40);");
    // 未在 edits 里的占位符原样保留
    expect(applySceneParts(src, { TITLE: '仅标题' })).toContain('@@VALUE@@');
  });

  it('★ 零件级改稿：parts 替换对应场景占位符后写回，改一字不重写整段代码', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cv-parts-'));
    try {
      const sceneJs = "window.TOTAL=2;window.ready=true;window.renderAt=(t)=>{const c=document.getElementById('c'),x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,c.width,c.height);x.fillStyle='#fff';x.font='80px sans-serif';x.fillText('@@TITLE@@',40,200);x.fillText('@@VALUE@@%',40,320);};";
      fs.writeFileSync(path.join(dir, 's1.html'), sceneJs, 'utf8');
      const pj = JSON.stringify({
        schemaVersion: 1, name: 'parts', resolution: '720p', fps: 24,
        scenes: [{ id: 's1', file: 's1.html', durationSec: 2 }],
      });
      const tool = new CodeVideoRenderTool();
      const r = await tool.execute({ projectJson: pj, projectDir: dir, parts: { s1: { TITLE: '新标题', VALUE: '42' } } } as any, { workspaceDir: dir } as any);
      expect((r as any).isError).toBeFalsy();
      const after = fs.readFileSync(path.join(dir, 's1.html'), 'utf8');
      expect(after).toContain("'新标题'");
      expect(after).toContain("'42%'");
      expect(after).not.toContain('@@TITLE@@');
      // 渲染计划仍产出
      expect((r as any)._meta.codeVideoPlan.parts).toEqual(['part-000-s1.mp4']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parts 引用不存在的场景 id → 明确报错（不静默）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cv-parts-'));
    try {
      fs.writeFileSync(path.join(dir, 's1.html'), 'window.TOTAL=1;window.ready=true;window.renderAt=()=>{};', 'utf8');
      const pj = JSON.stringify({
        schemaVersion: 1, name: 'p', resolution: '720p', fps: 24,
        scenes: [{ id: 's1', file: 's1.html', durationSec: 1 }],
      });
      const tool = new CodeVideoRenderTool();
      const r = await tool.execute({ projectJson: pj, projectDir: dir, parts: { nope: { X: '1' } } } as any, { workspaceDir: dir } as any);
      expect((r as any).isError).toBe(true);
      expect(JSON.stringify(r.content)).toContain('不存在的场景 id');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
