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
    expect(tool.inputSchema.properties.op.enum).toEqual(['get', 'save', 'patch_shot', 'record_output', 'link_clip']);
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
