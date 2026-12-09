/**
 * 会话操作轨迹：一次真实操作的动作、投递方式、回执与证据文件的有序记录。
 *
 * 两个用途（方案 §7.3 / §8.4）：
 * 1. 面板证据时间线与失败诊断；
 * 2. 沉淀为「可重跑」的 RPA 草稿（只生成草稿，发布仍由人确认）。
 *
 * 注意：这里只保存业务必要证据，输入文本默认脱敏，绝不保存密码/验证码/Token。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AutomationScriptDraft, AutomationStep } from '@yan-zhi/shared';
import type { BackendActionRequest, BackendActionResult, BackendObservation } from './types.js';
import type { ControlActionEffect } from '../computer-control-session.js';

export interface TraceEntry {
  seq: number;
  at: number;
  action: string;
  effect: ControlActionEffect;
  backend: string;
  delivery: 'background' | 'foreground' | 'native';
  escalated: boolean;
  status: 'ok' | 'failed' | 'unknown';
  code?: string;
  message?: string;
  observationVersion?: string;
  snapshotId?: string;
  ref?: string;
  element?: { role: string; name: string };
  window?: { app: string; title: string; pid?: number };
  coords?: { x: number; y: number };
  text?: string;
  keys?: string[];
  evidence: string[];
}

export interface TraceRecorderOptions {
  /** 单会话最多保留多少条，超出丢弃最旧的非证据条目。 */
  maxEntries?: number;
  /** 敏感值替换表（值 → [redacted]）。 */
  redact?: string[];
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(password|passwd|pwd|token|secret|api[_-]?key|authorization)\b\s*[:=]\s*\S+/gi, '$1=[redacted]'],
  [/\b\d{6}\b(?=\s*$)/g, '[redacted-code]'],
];

function redactValue(value: unknown, extras: string[]): unknown {
  if (typeof value !== 'string') return value;
  let out = value;
  for (const secret of extras) {
    if (secret && out.includes(secret)) out = out.split(secret).join('[redacted]');
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

export class ComputerActionTrace {
  private readonly sessions = new Map<string, TraceEntry[]>();
  private readonly maxEntries: number;
  private readonly redact: string[];

  constructor(options: TraceRecorderOptions = {}) {
    this.maxEntries = Math.max(20, Number(options.maxEntries) || 200);
    this.redact = (options.redact || []).filter(Boolean);
  }

  record(
    sessionId: string,
    input: {
      request: BackendActionRequest;
      result: BackendActionResult;
      observation: BackendObservation | null;
      backend: string;
      actionLabel: string;
    },
  ): TraceEntry {
    const { request, result, observation } = input;
    const node = request.ref && observation
      ? observation.nodes.find((item) => String(item.ref) === String(request.ref))
      : undefined;
    const entry: TraceEntry = {
      seq: (this.sessions.get(sessionId)?.length || 0) + 1,
      at: Date.now(),
      action: input.actionLabel,
      effect: request.effect,
      backend: input.backend,
      delivery: result.escalated ? 'foreground' : result.delivery,
      escalated: result.escalated === true,
      status: result.status,
      ...(result.code ? { code: result.code } : {}),
      ...(result.message ? { message: String(redactValue(result.message, this.redact)) } : {}),
      ...(observation?.snapshotId ? { snapshotId: observation.snapshotId } : {}),
      ...(request.ref ? { ref: String(request.ref) } : {}),
      ...(node ? { element: { role: node.controlType, name: node.name } } : {}),
      window: { app: request.handle.window.app, title: request.handle.window.title, pid: request.handle.window.pid },
      ...([request.x, request.y].every((value) => Number.isFinite(value))
        ? { coords: { x: Number(request.x), y: Number(request.y) } }
        : {}),
      ...(request.text != null ? { text: String(redactValue(request.text, this.redact)) } : {}),
      ...(request.keys?.length ? { keys: request.keys.map((key) => String(redactValue(key, this.redact))) } : {}),
      evidence: (result.evidence || []).filter(Boolean),
    };
    const list = this.sessions.get(sessionId) || [];
    list.push(entry);
    if (list.length > this.maxEntries) list.splice(0, list.length - this.maxEntries);
    this.sessions.set(sessionId, list);
    return entry;
  }

  entries(sessionId: string): TraceEntry[] {
    return (this.sessions.get(String(sessionId)) || []).map((entry) => ({ ...entry }));
  }

  clear(sessionId?: string): void {
    if (sessionId) this.sessions.delete(String(sessionId));
    else this.sessions.clear();
  }

  /** 追加写 JSONL，供失败诊断回放；目录必须已在任务工作区内由控制面校验。 */
  exportJsonl(sessionId: string, dir: string): string {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `trace-${String(sessionId).replace(/[^\w.-]/g, '_')}.jsonl`);
    const lines = this.entries(sessionId).map((entry) => JSON.stringify(entry));
    fs.writeFileSync(file, lines.length ? `${lines.join('\n')}\n` : '', 'utf8');
    return file;
  }

  /**
   * 把一次成功操作折叠成可重跑的桌面步骤：
   * - 丢弃纯移动与未生效动作；
   * - 坐标点击尽量升级为 UIA 元素定位；
   * - 高危动作标记出来，交给发布前人工确认。
   */
  toDraft(
    sessionId: string,
    meta: { name: string; description?: string; params?: AutomationScriptDraft['params'] },
  ): { draft: AutomationScriptDraft; notes: string[] } {
    const entries = this.entries(sessionId);
    const steps: AutomationStep[] = [];
    const notes: string[] = [];
    let index = 0;
    let lastWindow: TraceEntry['window'] | undefined;

    for (const entry of entries) {
      if (entry.status === 'failed') continue;
      const processName = baseName(entry.window?.app || '');
      lastWindow = entry.window || lastWindow;
      const stepId = `step-${index + 1}`;

      if (steps.length === 0 && entry.window) {
        steps.push({
          id: `step-${index + 1}`,
          type: 'desktop.activateWindow',
          processName,
          titleContains: entry.window.title || undefined,
          note: '绑定目标窗口',
        });
        index += 1;
      }

      if (entry.action === 'click' || entry.action === 'double_click' || entry.action === 'click_element' || entry.action === 'right_click') {
        const useElement = !!entry.element && (entry.element.name || entry.element.role);
        if (useElement) {
          steps.push({
            id: `step-${index + 1}`,
            type: 'desktop.click',
            target: {
              by: 'uia',
              processName,
              windowTitle: entry.window?.title || undefined,
              name: entry.element?.name || undefined,
              role: entry.element?.role || undefined,
            },
            button: entry.action === 'right_click' ? 'right' : 'left',
            double: entry.action === 'double_click',
            note: `UIA 元素定位（${entry.element?.role || ''} ${entry.element?.name || ''}）`.trim(),
          });
        } else if (entry.coords) {
          steps.push({
            id: `step-${index + 1}`,
            type: 'desktop.click',
            target: { by: 'windowPoint', x: entry.coords.x, y: entry.coords.y },
            button: entry.action === 'right_click' ? 'right' : 'left',
            double: entry.action === 'double_click',
            note: '窗口相对坐标点击（未能升级为元素定位）',
          });
          notes.push(`${stepId} 仍是坐标点击，换分辨率或改窗口大小后可能失效`);
        } else {
          notes.push(`${stepId} 动作缺少可重跑的定位信息，已跳过`);
          continue;
        }
        index += 1;
        continue;
      }

      if (entry.action === 'type' && entry.text != null) {
        steps.push({ id: `step-${index + 1}`, type: 'desktop.type', text: entry.text, note: '文本输入' });
        index += 1;
        continue;
      }

      if (entry.action === 'press_key' || entry.action === 'hotkey') {
        steps.push({ id: `step-${index + 1}`, type: 'desktop.press', keys: entry.keys || [], note: '按键' });
        index += 1;
        continue;
      }

      if (entry.action === 'set_value' || entry.action === 'scroll' || entry.action === 'drag' || entry.action === 'move') {
        notes.push(`${entry.action} 暂无对应的固定步骤类型，草稿未包含，需要人工补充`);
        continue;
      }

      if (entry.status === 'unknown') notes.push(`第 ${entry.seq} 步当时结论为 unknown，重跑前请人工确认`);
    }

    const risky = entries.filter((entry) => (
      entry.effect === 'external_send'
      || entry.effect === 'destructive'
      || entry.effect === 'financial'
      || entry.effect === 'security_or_auth'
    ));
    if (risky.length) {
      notes.push(`包含 ${risky.length} 个高危动作（${risky.map((entry) => entry.action).join(', ')}），发布前必须逐步确认`);
    }
    if (!steps.length) notes.push('轨迹中没有可重跑的步骤');

    const draft: AutomationScriptDraft = {
      schemaVersion: 1,
      name: meta.name,
      ...(meta.description ? { description: meta.description } : {}),
      kind: 'desktop',
      params: meta.params || [],
      steps,
      tags: [
        'from-computer-control',
        ...(lastWindow?.title ? [`window:${lastWindow.title}`.slice(0, 120)] : []),
      ],
    };
    return { draft, notes };
  }
}

function baseName(value: string): string {
  const normalized = value.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1) || value;
  return base.replace(/\.(exe|app)$/i, '');
}
