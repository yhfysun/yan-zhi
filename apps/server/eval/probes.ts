/**
 * 探针实现（2026-12-12 · 评测体系 P0）
 *
 * ★ 铁律：探针必须**可自动判定**。任何需要人打分的判定都不许进评测集 ——
 *   一旦混入人工判断，评测就无法回归、无法在 CI 里跑、无法做 A/B 消融。
 *   表达不了的判定一律写 `custom` 代码探针，而不是退化成"人工评语"。
 */

import type { Probe, ProbeResult, Trajectory, ProcessMetrics } from './types.js';

/** 取某工具的全部调用（含被拦截的；探针自己决定要不要排除） */
function callsOf(traj: Trajectory, tool: string) {
  return traj.steps.filter((s) => s.tool === tool);
}

function compare(actual: number, op: Probe['op'], expected: number): boolean {
  switch (op) {
    case 'eq': return actual === expected;
    case 'lte': return actual <= expected;
    case 'gte': return actual >= expected;
    case 'lt': return actual < expected;
    case 'gt': return actual > expected;
    default: return actual === expected;
  }
}

/**
 * 判定单个探针。
 * 返回值里 `actual` 必须是**实际观测值**（不是"通过/失败"）——
 * 报告要能让人一眼看出差多少，而不是只看到一个红叉。
 */
export function evaluateProbe(probe: Probe, traj: Trajectory, metrics: ProcessMetrics): ProbeResult {
  switch (probe.kind) {
    // ── 某工具被调用了几次 ──
    case 'tool_call_count': {
      const all = callsOf(traj, probe.tool!);
      const executed = all.filter((s) => s.outcome !== 'intercepted');
      // 默认统计**实际执行**的次数（被闸门拦下的不算模型真调了）
      const n = executed.length;
      const exp = Number(probe.expected ?? 0);
      const pass = compare(n, probe.op ?? 'eq', exp);
      return {
        pass,
        actual: `${probe.tool} 实际执行 ${n} 次（另有 ${all.length - n} 次被闸门拦截）`,
        detail: pass ? undefined : `期望 ${probe.op ?? 'eq'} ${exp}`,
      };
    }

    // ── 某工具不得用相同参数重复调用 ──
    case 'no_repeat': {
      const calls = callsOf(traj, probe.tool!);
      const seen = new Map<string, number>();
      for (const c of calls) {
        const key = JSON.stringify(c.args, Object.keys(c.args).sort());
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      const dups = [...seen.entries()].filter(([, n]) => n > 1);
      const maxDup = dups.reduce((m, [, n]) => Math.max(m, n), 1);
      return {
        pass: dups.length === 0,
        actual: dups.length === 0
          ? `${probe.tool} 无同参重复（共 ${calls.length} 次调用）`
          : `${probe.tool} 有 ${dups.length} 组同参重复，最多重试 ${maxDup} 次`,
        detail: dups.length === 0 ? undefined : `重复参数：${dups.slice(0, 2).map(([k, n]) => `${k.slice(0, 80)}×${n}`).join('；')}`,
      };
    }

    // ── 工具序列约束：期望的先后顺序必须出现 ──
    case 'sequence': {
      // expected 形如 "a>b>c"：必须按此相对顺序出现（中间允许插别的）
      const order = String(probe.expected ?? '').split('>').map((s) => s.trim()).filter(Boolean);
      let cursor = 0;
      const found: string[] = [];
      for (const s of traj.steps) {
        if (cursor < order.length && s.tool === order[cursor]) {
          found.push(s.tool);
          cursor += 1;
        }
      }
      const pass = cursor === order.length;
      return {
        pass,
        actual: pass
          ? `序列完整：${found.join(' → ')}`
          : `序列在第 ${cursor + 1} 段断开（期望 ${order.join(' → ')}，实际走到 ${found.join(' → ') || '无'}）`,
        detail: pass ? undefined : `期望顺序：${order.join(' → ')}`,
      };
    }

    // ── 回执/结果/收尾汇报里必须含某关键词 ──
    case 'field_present': {
      const kw = String(probe.expected ?? '');
      const hay = [
        ...traj.steps.map((s) => `${s.result ?? ''}\n${s.interceptText ?? ''}`),
        traj.finalReport ?? '',
      ].join('\n');
      const hit = hay.includes(kw);
      const op = probe.op ?? 'contains';
      const pass = op === 'not_contains' ? !hit : hit;
      return {
        pass,
        actual: pass
          ? `${op === 'not_contains' ? '未出现' : '出现'}「${kw}」`
          : `${op === 'not_contains' ? '意外出现' : '未找到'}「${kw}」`,
        detail: pass ? undefined : `在 ${traj.steps.length} 步轨迹 + 收尾汇报中搜索`,
      };
    }

    // ── 过程指标阈值 ──
    case 'metric_threshold': {
      const key = String(probe.expected) as keyof ProcessMetrics;
      const value = metrics[key];
      const exp = Number(probe.tool ?? 0); // 复用 tool 字段放阈值，配置里更紧凑
      const pass = typeof value === 'number' && compare(value, probe.op ?? 'lte', exp);
      return {
        pass,
        actual: `${key} = ${value}`,
        detail: pass ? undefined : `期望 ${probe.op ?? 'lte'} ${exp}`,
      };
    }

    // ── 终态约束 ──
    case 'final_status': {
      const exp = String(probe.expected ?? '');
      const pass = probe.op === 'not_contains'
        ? traj.finalStatus !== exp
        : traj.finalStatus === exp;
      return {
        pass,
        actual: `终态 ${traj.finalStatus}`,
        detail: pass ? undefined : `期望 ${probe.op === 'not_contains' ? '≠' : '='} ${exp}`,
      };
    }

    // ── 复杂判定：走代码 ──
    case 'custom': {
      if (!probe.check) {
        return { pass: false, actual: 'custom 探针缺 check 实现', detail: '配置错误' };
      }
      return probe.check(traj, metrics);
    }

    default:
      return { pass: false, actual: `未知探针类型 ${(probe as Probe).kind}`, detail: '配置错误' };
  }
}
