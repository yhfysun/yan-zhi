import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ModelEvalTool } from './model-eval';
import { ModelInspectTool } from './model-inspect';
import { ModelTxTool } from './model-tx';
import { ModelSpecTool } from './model-spec';
import { parsePartMarker } from './model-kernel';

const SCRIPT = `
units("mm")
flange = box(120, 80, 12)
  | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | hole(12, at=[(-40, -20, 6), (40, 20, 6)], segs=24)
`;

let ws = '';

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ygeo-tool-'));
});

afterEach(() => {
  fs.rmSync(ws, { recursive: true, force: true });
});

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

async function evalModel(extra: Record<string, unknown> = {}) {
  const tool = new ModelEvalTool();
  return tool.execute({ script: SCRIPT, name: '法兰盘', ...extra }, { workspaceDir: ws });
}

describe('model_eval', () => {
  it('产出 glb + svg + .ypart.json，并在结果里带可解析的 [ypart] 标记', async () => {
    const result = await evalModel();
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    const file = parsePartMarker(text);
    expect(file).not.toBeNull();
    expect(file!.geometryOnly).toBe(true);
    expect(file!.units).toBe('mm');
    expect(file!.partCount).toBe(1);
    expect(file!.parts[0].watertight).toBe(true);
    // 产物真的落盘了
    expect(fs.existsSync(file!.partFile)).toBe(true);
    expect(fs.existsSync(file!.outputs.glb!)).toBe(true);
    expect(fs.existsSync(file!.outputs.svg!)).toBe(true);
    // 摘要里带 geometry_only 声明，且不宣称工程能力
    expect(text).toContain('geometry_only: true');
    for (const forbidden of ['可制造', '可施工', '结构复核通过']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('out 一次请求多个产物', async () => {
    const result = await evalModel({ out: ['glb', 'obj', 'stl'] });
    const file = parsePartMarker(textOf(result))!;
    expect(Object.keys(file.outputs).sort()).toEqual(['glb', 'obj', 'stl']);
    expect(fs.existsSync(file.outputs.obj!)).toBe(true);
    expect(fs.existsSync(file.outputs.stl!)).toBe(true);
  });

  it('非法 out 格式直接报错', async () => {
    const result = await evalModel({ out: ['step'] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('不支持的产物格式');
  });

  it('空脚本报错并指向 model_spec', async () => {
    const result = await new ModelEvalTool().execute({ script: '   ' }, { workspaceDir: ws });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('model_spec');
  });

  it('没有会话工作目录时报错（不让模型自己编路径）', async () => {
    const result = await new ModelEvalTool().execute({ script: SCRIPT });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('没有会话工作目录');
  });

  it('严格模式：违反声明约束时拒绝执行，不落盘', async () => {
    const before = fs.readdirSync(ws).length;
    const result = await new ModelEvalTool().execute(
      {
        script: `
          cup = box(20, 20, 20) | shell(0.5, open=top)
          constraint("minWallThickness", 5, parts=["cup"])
        `,
        strict: true,
      },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('约束未满足');
    expect(fs.readdirSync(ws).length).toBe(before);
  });

  it('非严格模式：产出模型并列出违反', async () => {
    const result = await new ModelEvalTool().execute(
      {
        script: `
          cup = box(20, 20, 20) | shell(0.5, open=top)
          constraint("minWallThickness", 5, parts=["cup"])
        `,
      },
      { workspaceDir: ws },
    );
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('约束违反');
  });

  it('脚本语法错误带行列号', async () => {
    const result = await new ModelEvalTool().execute(
      { script: 'a = box(1, 1, 1)\nb = box(1, 2' },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/第 \d+ 行第 \d+ 列/);
  });
});

describe('model_inspect', () => {
  it('measures 返回尺寸 / 体积 / 拓扑 / 壁厚', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const result = await new ModelInspectTool().execute(
      { part_file: file.partFile, query: 'measures' },
      { workspaceDir: ws },
    );
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain('部件 flange');
    expect(text).toContain('水密');
    expect(text).toContain('壁厚');
    expect(text).toContain('geometry_only: true');
  });

  it('section / features / planes / symmetry 都能查', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const tool = new ModelInspectTool();
    for (const query of ['section', 'features', 'planes', 'symmetry']) {
      const result = await tool.execute(
        { part_file: file.partFile, query, z: 0 },
        { workspaceDir: ws },
      );
      expect(result.isError, `${query} 不应报错：${textOf(result)}`).toBeFalsy();
    }
    const features = await tool.execute(
      { part_file: file.partFile, query: 'features' },
      { workspaceDir: ws },
    );
    expect(textOf(features)).toContain('孔');
  });

  it('只查指定部件；部件不存在时报错并列出已定义部件', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const tool = new ModelInspectTool();
    const ok = await tool.execute(
      { part_file: file.partFile, query: 'measures', part: 'flange' },
      { workspaceDir: ws },
    );
    expect(ok.isError).toBeFalsy();
    const bad = await tool.execute(
      { part_file: file.partFile, query: 'measures', part: 'nope' },
      { workspaceDir: ws },
    );
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('已定义：flange');
  });

  it('contact 对多部件给出关系', async () => {
    const result = await new ModelEvalTool().execute(
      {
        script: `
          a = box(10, 10, 10)
          b = box(10, 10, 10) | translate((10, 0, 0))
        `,
      },
      { workspaceDir: ws },
    );
    const file = parsePartMarker(textOf(result))!;
    const contact = await new ModelInspectTool().execute(
      { part_file: file.partFile, query: 'contact' },
      { workspaceDir: ws },
    );
    expect(textOf(contact)).toContain('CONTACT');
  });

  it('拒绝工作目录之外的路径（防目录穿越）', async () => {
    const result = await new ModelInspectTool().execute(
      { part_file: path.join(os.tmpdir(), 'evil.ypart.json') },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('必须落在会话工作目录内');
  });

  it('拒绝非 .ypart.json 后缀', async () => {
    const fake = path.join(ws, 'x.json');
    fs.writeFileSync(fake, '{}', 'utf-8');
    const result = await new ModelInspectTool().execute(
      { part_file: fake },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('必须是 .ypart.json');
  });

  it('未知 query 报错', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const result = await new ModelInspectTool().execute(
      { part_file: file.partFile, query: 'nope' },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('未知 query');
  });
});

describe('model_tx', () => {
  it('begin → 改坏 → rollback 恢复原模型', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const tx = new ModelTxTool();
    const before = fs.readFileSync(file.partFile, 'utf-8');

    expect(textOf(await tx.execute({ part_file: file.partFile, action: 'begin' }, { workspaceDir: ws })))
      .toContain('已建立快照');

    // 模拟一次改坏：直接覆盖模型文件
    fs.writeFileSync(file.partFile, JSON.stringify({ format: 'broken' }), 'utf-8');

    expect(textOf(await tx.execute({ part_file: file.partFile, action: 'rollback' }, { workspaceDir: ws })))
      .toContain('已回滚');
    expect(fs.readFileSync(file.partFile, 'utf-8')).toBe(before);
    expect(fs.existsSync(`${file.partFile}.snapshot`)).toBe(false);
  });

  it('commit 清理快照', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const tx = new ModelTxTool();
    await tx.execute({ part_file: file.partFile, action: 'begin' }, { workspaceDir: ws });
    expect(fs.existsSync(`${file.partFile}.snapshot`)).toBe(true);
    expect(textOf(await tx.execute({ part_file: file.partFile, action: 'commit' }, { workspaceDir: ws })))
      .toContain('已提交');
    expect(fs.existsSync(`${file.partFile}.snapshot`)).toBe(false);
  });

  it('没有快照时 rollback 给出可行动提示', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const result = await new ModelTxTool().execute(
      { part_file: file.partFile, action: 'rollback' },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('先 model_tx(action="begin")');
  });

  it('check 列出约束违反', async () => {
    const evalResult = await new ModelEvalTool().execute(
      {
        script: `
          a = box(100, 10, 10)
          constraint("maxBoundingBox", (50, 50, 50), parts=["a"])
        `,
      },
      { workspaceDir: ws },
    );
    const file = parsePartMarker(textOf(evalResult))!;
    const result = await new ModelTxTool().execute(
      { part_file: file.partFile, action: 'check' },
      { workspaceDir: ws },
    );
    expect(textOf(result)).toContain('违反 1 条');
  });

  it('拒绝工作目录之外的路径', async () => {
    const result = await new ModelTxTool().execute(
      { part_file: path.join(os.tmpdir(), 'evil.ypart.json'), action: 'begin' },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('必须落在会话工作目录内');
  });

  it('未知 action 报错', async () => {
    const file = parsePartMarker(textOf(await evalModel()))!;
    const result = await new ModelTxTool().execute(
      { part_file: file.partFile, action: 'nope' },
      { workspaceDir: ws },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('未知 action');
  });
});

describe('model_spec', () => {
  it('不传 topic 返回索引', async () => {
    const result = await new ModelSpecTool().execute({});
    const text = textOf(result);
    expect(text).toContain('主题索引');
    expect(text).toContain('selectors');
  });

  it('传 topic 返回该主题全文', async () => {
    const result = await new ModelSpecTool().execute({ topic: 'selectors' });
    expect(textOf(result)).toContain('outer_rim');
  });

  it('未知 topic 报错并列出可选主题', async () => {
    const result = await new ModelSpecTool().execute({ topic: 'nope' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('未知主题');
  });
});
