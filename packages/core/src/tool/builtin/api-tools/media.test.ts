import { describe, expect, it } from 'vitest';
import { registerMediaTools } from './media';

function toolsOf(): any[] {
  const map = new Map<any, any>();
  registerMediaTools(map);
  return map.get('media') || [];
}

describe('media API tools · drama production', () => {
  it('exposes the shared drama_project state and output recording contract', () => {
    const tool = toolsOf().find((item) => item.name === 'drama_project');
    expect(tool).toBeTruthy();
    expect(tool.inputSchema.properties.op.enum.slice(0, 5))
      .toEqual(['get', 'save', 'patch_shot', 'record_output', 'link_clip']);
    // P2 起扩了受控 op（外部渲染/确认单/批量队列等），向后兼容保留前 5 个
    expect(tool.inputSchema.properties.op.enum).toContain('external_render_submit');
    expect(tool.inputSchema.properties.op.enum).toContain('external_render_dispatch');
    expect(tool.inputSchema.properties.op.enum).toContain('external_render_refresh');
    expect(tool.inputSchema.properties.op.enum).toContain('engine_status');
    expect(tool.inputSchema.properties.op.enum).toContain('engine_models');
    expect(tool.inputSchema.properties.op.enum).toContain('image_process_models');
    expect(tool.inputSchema.properties.op.enum).toContain('image_process');
    expect(tool.inputSchema.properties.engine.enum).toEqual(['libtv', 'happywan']);
    expect(tool.inputSchema.properties.operation.enum).toEqual([
      'remove-background',
      'erase-region',
      'layer-separation',
      'ai-region-edit',
    ]);
    expect(tool.inputSchema.properties.skillIds.type).toBe('array');
    expect(tool.inputSchema.properties.skillScope.enum).toEqual(['once', 'project', 'session']);
    expect(tool.inputSchema.properties.rightsConfirmed.type).toBe('boolean');
    expect(tool.inputSchema.properties.op.enum).toContain('batch_queue');
    expect(tool.inputSchema.properties.output.properties.kind.enum).toEqual(['image', 'video', 'audio', 'subtitle', 'final']);
    expect(tool.inputSchema.properties.clipProjectId).toBeTruthy();
  });

  it('exposes executable clarity enhancement inside media_edit', () => {
    const tool = toolsOf().find((item) => item.name === 'media_edit');
    expect(tool).toBeTruthy();
    expect(tool.inputSchema.properties.op.enum).toContain('enhance');
    expect(tool.inputSchema.properties.interpolate.enum).toEqual(['off', 'blend', 'mci']);
    expect(tool.inputSchema.properties.sharpen.type).toBe('number');
    expect(tool.inputSchema.properties.grain.type).toBe('number');
  });
});
