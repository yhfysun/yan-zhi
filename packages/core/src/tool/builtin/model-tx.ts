// model_tx 内置工具 —— 模型事务：快照 / 回滚 / 提交 / 约束校验。
//
// 工具是无状态的，所以事务落在文件上：
//   begin    复制一份 .ypart.json 作为快照
//   rollback 用快照覆盖当前文件（丢掉 begin 之后的改动）
//   commit   删掉快照，确认当前状态
//   check    只校验约束，不改文件
//
// 硬约束 4：part_file 必须落在会话工作目录内，否则拒绝 ——
// 模型不能借事务把文件写到任意位置。

import path from 'node:path';
import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { toolError } from '../result';
import { ygeo } from '@yan-zhi/shared';
import { assertInWorkspace, readModelFileOnSurface } from './model-kernel';
import { getToolFs } from './tool-fs';

const ACTIONS = ['begin', 'commit', 'rollback', 'check'] as const;
type Action = typeof ACTIONS[number];

function snapshotPathOf(partFile: string): string {
  return `${partFile}.snapshot`;
}

export class ModelTxTool implements BuiltInTool {
  name = 'model_tx';

  description =
    '模型事务：begin 建快照 / rollback 回滚到快照 / commit 提交并删快照 / check 只校验约束。'
    + 'part_file 传 model_eval 返回的 .ypart.json 路径（必须落在会话工作目录内）。'
    + '多轮修改前先 begin；某一步把几何改坏了就 rollback，不必重跑整条脚本。'
    + 'check 会列出全部约束违反（壁厚下限 / 间隙下限 / 水密 / 包围盒上限）。'
    + '★ 约束只校验几何事实，不构成工艺或结构复核结论。';

  inputSchema = {
    type: 'object',
    properties: {
      part_file: { type: 'string', description: 'model_eval 返回的 .ypart.json 绝对路径' },
      action: { type: 'string', enum: [...ACTIONS], description: '事务动作' },
    },
    required: ['part_file', 'action'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    try {
      const partFile = String(args.part_file || '').trim();
      const action = String(args.action || '') as Action;
      if (!ACTIONS.includes(action)) {
        return toolError(`Error: 未知 action "${action}"（可选：${ACTIONS.join(' / ')}）`);
      }
      assertInWorkspace(partFile, ctx?.workspaceDir || '');

      const snapshot = snapshotPathOf(partFile);
      const fsp = getToolFs();

      if (action === 'check') {
        const model = await readModelFileOnSurface(partFile);
        const violations = ygeo.checkConstraints(model);
        const lines = [
          `check：约束 ${model.constraints.length} 条，违反 ${violations.length} 条`,
          ...violations.map((v) => `  ${v.message}`),
          'geometry_only: true（仅几何事实）',
        ];
        return { content: [{ type: 'text', text: lines.join('\n') }] };
      }

      if (action === 'begin') {
        if (!(await fsp.exists(partFile))) return toolError(`Error: 模型文件不存在：${partFile}`);
        if (fsp.copy) await fsp.copy(partFile, snapshot);
        else await fsp.writeFile(snapshot, await fsp.readFile(partFile));
        return {
          content: [{
            type: 'text',
            text: `已建立快照：${snapshot}\n回滚用 model_tx(action="rollback", part_file="${partFile}")`,
          }],
        };
      }

      if (action === 'rollback') {
        if (!(await fsp.exists(snapshot))) {
          return toolError(`Error: 没有可回滚的快照（${snapshot} 不存在）；先 model_tx(action="begin")`);
        }
        await fsp.writeFile(partFile, await fsp.readFile(snapshot));
        await fsp.remove(snapshot);
        return {
          content: [{ type: 'text', text: `已回滚到快照：${path.basename(partFile)}` }],
        };
      }

      // commit
      if (!(await fsp.exists(partFile))) return toolError(`Error: 模型文件不存在：${partFile}`);
      await fsp.remove(snapshot);
      return {
        content: [{ type: 'text', text: `已提交：${path.basename(partFile)}（快照已清理）` }],
      };
    } catch (e) {
      return toolError(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
