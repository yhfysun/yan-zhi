// 运行时硬只读闸门的守门测试（2026-12-05 · Selune-Agent工程机制接入方案 §5.3/§7.3）
//
// ★ 这个文件守的是**"审查者不能写"**这条硬边界。
//   方案原文：「仅使用提示词声明"只读"不算满足验收。」
//   —— 审查 Agent 若能写代码，就变成"编码者自写自审"，正是方案要消灭的盲区。
//
// ★ 判据不写"正常只读工具能过"（那是废话），而是钉**每一条绕过路径**：
//   ① 直接写文件        ② 命令执行逃逸        ③ 委派子体（间接写权限）
//   ④ 外部来源工具      ⑤ 浏览器写类          ⑥ 白名单命令与任意命令的差别
//
// ★ 特别注意 ③：委派工具自身不写文件，最容易在"按副作用判"的登记时被漏掉。

import { describe, it, expect } from 'vitest';
import {
  checkHardReadonly,
  filterHardReadonlyTools,
  hardReadonlyPrompt,
  listHardDeniedTools,
} from '../src/hard-readonly-gate';

describe('★★ 硬拒绝：直接写类工具必须被拒', () => {
  it('file_write / file_edit 被拒', () => {
    for (const t of ['file_write', 'file_edit']) {
      const v = checkHardReadonly('code_reviewer', t);
      expect(v.allowed).toBe(false);
      expect(v.category).toBe('write');
      expect(v.reason).toContain(t);
    }
  });

  it('知识库写入被拒（知识审计员尤其重要）', () => {
    for (const t of ['knowledge_write', 'knowledge_edit', 'knowledge_compile_apply', 'kb_write']) {
      const v = checkHardReadonly('knowledge_auditor', t);
      expect(v.allowed).toBe(false);
      expect(v.category).toBe('write');
    }
  });

  it('笔记与记忆写入被拒', () => {
    for (const t of ['note_write', 'note_edit', 'api_space_memory_append']) {
      expect(checkHardReadonly('knowledge_auditor', t).allowed).toBe(false);
    }
  });

  it('设备与桌面语义写入被拒', () => {
    for (const t of ['device_eval', 'computer_type', 'computer_click_element', 'computer_open_app']) {
      expect(checkHardReadonly('code_reviewer', t).allowed).toBe(false);
    }
  });
});

describe('★★★ 绕过路径：委派子体 = 间接写权限，必须硬拒', () => {
  it('call_agent / spawn_subagent 被拒', () => {
    for (const t of ['call_agent', 'spawn_subagent', 'route_agent']) {
      const v = checkHardReadonly('code_reviewer', t);
      expect(v.allowed).toBe(false);
      expect(v.category).toBe('delegation');
    }
  });

  it('plan_tasks / reassign_task 被拒（多智能体编排同样能派出会写的子体）', () => {
    for (const t of ['plan_tasks', 'reassign_task']) {
      const v = checkHardReadonly('code_reviewer', t);
      expect(v.allowed).toBe(false);
      expect(v.category).toBe('delegation');
    }
  });

  it('app_create_task 被拒（新建任务的智能体可执行任意写工具）', () => {
    expect(checkHardReadonly('code_reviewer', 'app_create_task').allowed).toBe(false);
  });

  it('委派类优先级高于写类 —— 理由要说清是"间接获得写权限"', () => {
    const v = checkHardReadonly('code_reviewer', 'call_agent');
    expect(v.reason).toContain('间接获得写权限');
  });
});

describe('★★ 绕过路径：命令执行与外部工具', () => {
  it('cmd_exec / python_exec 被拒（可执行任意命令）', () => {
    for (const t of ['cmd_exec', 'python_exec']) {
      const v = checkHardReadonly('code_reviewer', t);
      expect(v.allowed).toBe(false);
      expect(v.category).toBe('command');
    }
  });

  it('code_verify 在白名单内 → 放行（审查者需读验证证据，可补跑检查）', () => {
    expect(checkHardReadonly('code_reviewer', 'code_verify').allowed).toBe(true);
  });

  it('codex_exec / sandbox_exec 被拒（它们能跑任意命令）', () => {
    for (const t of ['codex_exec', 'sandbox_exec', 'git_push']) {
      expect(checkHardReadonly('code_reviewer', t).allowed).toBe(false);
    }
  });

  it('外部来源工具（custom_/mcp_/wf_）被拒 —— 副作用不可判定', () => {
    for (const t of ['custom_anything', 'mcp_some_tool', 'wf_node']) {
      const v = checkHardReadonly('code_reviewer', t);
      expect(v.allowed).toBe(false);
      expect(v.category).toBe('uncontrollable');
    }
  });

  it('浏览器写类被拒，浏览器读类放行', () => {
    for (const t of ['browser_click', 'browser_type', 'browser_submit_form', 'browser_upload']) {
      expect(checkHardReadonly('code_reviewer', t).allowed).toBe(false);
    }
    for (const t of ['browser_navigate', 'browser_get_page_content', 'browser_get_dom']) {
      expect(checkHardReadonly('code_reviewer', t).allowed).toBe(true);
    }
  });
});

describe('只读工具必须放行（否则审查者没法干活）', () => {
  it('文件读取类放行', () => {
    for (const t of ['file_read', 'file_list', 'fs_read', 'grep', 'code_refs', 'code_graph', 'code_symbols']) {
      expect(checkHardReadonly('code_reviewer', t).allowed).toBe(true);
    }
  });

  it('Git 只读查询放行', () => {
    for (const t of ['git_status', 'git_diff', 'git_log']) {
      expect(checkHardReadonly('code_reviewer', t).allowed).toBe(true);
    }
  });

  it('未知工具默认放行（不靠穷举清单兜底）', () => {
    expect(checkHardReadonly('code_reviewer', 'some_new_read_tool').allowed).toBe(true);
  });
});

describe('工具清单裁剪：模型看不到被拒的工具', () => {
  it('被硬拒的工具从清单里消失', () => {
    const tools = [
      { name: 'file_read' },
      { name: 'file_write' },
      { name: 'call_agent' },
      { name: 'code_verify' },
    ];
    const kept = filterHardReadonlyTools('code_reviewer', tools).map((t) => t.name);
    expect(kept).toEqual(['file_read', 'code_verify']);
  });

  it('兼容 OpenAI 风格的 function.name 形态', () => {
    const kept = filterHardReadonlyTools('code_reviewer', [
      { function: { name: 'file_write' } },
      { function: { name: 'file_read' } },
    ]).map((t) => t.function.name);
    expect(kept).toEqual(['file_read']);
  });
});

describe('提示词与诊断', () => {
  it('提示词说明"直接拒绝、不会弹授权"', () => {
    const p = hardReadonlyPrompt('code_reviewer');
    expect(p).toContain('直接拒绝');
    expect(p).toContain('不会弹授权');
  });

  it('诊断清单能列出被拒工具且不含放行项', () => {
    const denied = listHardDeniedTools('code_reviewer');
    expect(denied).toContain('file_write');
    expect(denied).toContain('call_agent');
    expect(denied).not.toContain('code_verify');
    expect(denied).not.toContain('file_read');
  });
});

describe('★★ 两个角色语义一致（同一套边界，不同说明）', () => {
  it('审查员与审计员面对同一批工具的判定完全一致', () => {
    const tools = ['file_write', 'call_agent', 'cmd_exec', 'custom_x', 'browser_click', 'file_read', 'code_verify'];
    for (const t of tools) {
      expect(checkHardReadonly('code_reviewer', t).allowed)
        .toBe(checkHardReadonly('knowledge_auditor', t).allowed);
    }
  });

  it('拒绝原因里带角色名（让模型知道自己在哪个身份下受限）', () => {
    expect(checkHardReadonly('knowledge_auditor', 'file_write').reason)
      .toContain('知识库审计员');
    expect(checkHardReadonly('code_reviewer', 'file_write').reason)
      .toContain('独立代码审查员');
  });
});
