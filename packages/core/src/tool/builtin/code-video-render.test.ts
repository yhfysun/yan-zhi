import { describe, expect, it } from 'vitest';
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
});
