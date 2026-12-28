import { describe, expect, it } from 'vitest';
import {
  OfficeTemplateListTool,
  OfficeTemplateRenderTool,
  OfficeTemplateSaveTool,
} from './office-templates';

describe('office template AI tools', () => {
  it('office_template_list 支持语义发现、查看详情和工作区模板', () => {
    const tool = new OfficeTemplateListTool();
    expect(tool.name).toBe('office_template_list');
    const schema = tool.inputSchema as any;
    expect(schema.properties.id).toBeDefined();
    expect(schema.properties.kind.enum).toEqual(['doc', 'sheet', 'slides']);
    expect(schema.properties.includeWorkspace).toBeDefined();
    expect(tool.description).toContain('语义判断');
    expect(tool.description).toContain('ask_user');
    expect(tool.description).toContain('没有合适模板');
  });

  it('office_template_render 要求模板 ID 和文件名，并提示先查字段', () => {
    const tool = new OfficeTemplateRenderTool();
    expect(tool.name).toBe('office_template_render');
    const schema = tool.inputSchema as any;
    expect(schema.required).toEqual(['templateId', 'name']);
    expect(tool.description).toContain('office_template_list({id})');
    expect(tool.description).toContain('工作区模板');
  });

  it('office_template_save 支持把大模型生成结果沉淀为模板', () => {
    const tool = new OfficeTemplateSaveTool();
    expect(tool.name).toBe('office_template_save');
    const schema = tool.inputSchema as any;
    expect(schema.required).toEqual(['path']);
    expect(schema.properties.description).toBeDefined();
    expect(schema.properties.tags).toBeDefined();
    expect(tool.description).toContain('沉淀为可复用工作区模板');
  });
});
