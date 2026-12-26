import { db } from '../db.js';
import { aclExistsSql } from './resource-acl.js';
import {
  listImSessions,
  switchImSession,
} from './im-session.js';
import type { ImAccessPolicy } from './im-access.js';
import { abortTask, findRunningTaskId, injectUserMessage } from '../llm-task-manager.js';
import type { ImPlatform } from './im/types.js';
import { modelPriorityOrderSql } from './model-ranking.js';

export const IM_COMMAND_NAMES = [
  'menu',
  'help',
  'session',
  'workspace',
  'models',
  'model',
  'stop',
  'steer',
  'new',
] as const;

export type ImCommandName = (typeof IM_COMMAND_NAMES)[number] | 'unknown';

export interface ParsedImCommand {
  name: ImCommandName;
  args: string;
}

export interface ImCommandPolicy {
  allowedCommands: string[];
}

export interface ImCommandResult {
  handled: true;
  ok: boolean;
  reply: string;
  card?: Record<string, any>;
}

export interface ImCommandInput {
  userId: string;
  connectorId: string;
  provider: ImPlatform;
  externalUser: string;
  senderId: string;
  isGroup: boolean;
  text: string;
  policy: ImCommandPolicy;
  clientMsgId?: string;
}

interface CurrentConversation {
  id: string;
  title: string;
  platform_id: string | null;
  model_id: string | null;
  space_id: string | null;
}

interface AccessibleModel {
  id: string;
  platformId: string;
  modelId: string;
  label: string;
}

interface AccessibleSpace {
  id: string;
  name: string;
}

export function defaultImCommandPolicy(): ImCommandPolicy {
  return { allowedCommands: ['*'] };
}

export function parseImCommand(text: string): ParsedImCommand | null {
  const raw = String(text || '').trim();
  const match = /^\/([a-z][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(raw);
  if (!match) return null;
  const name = match[1].toLowerCase();
  if (!IM_COMMAND_NAMES.includes(name as (typeof IM_COMMAND_NAMES)[number])) {
    return { name: 'unknown', args: raw };
  }
  return { name: name as ImCommandName, args: String(match[2] || '').trim() };
}

export function isImCommandAllowed(
  policy: ImCommandPolicy | ImAccessPolicy,
  command: ImCommandName,
): boolean {
  if (command === 'unknown') return true;
  const allowed = Array.isArray(policy.allowedCommands) ? policy.allowedCommands : ['*'];
  return allowed.includes('*') || allowed.includes(command);
}

function trimLabel(value: unknown, max = 36): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function currentConversation(
  userId: string,
  connectorId: string,
  externalUser: string,
): CurrentConversation | null {
  const row = db.prepare(
    `SELECT c.id, c.title, c.platform_id, c.model_id, c.space_id
     FROM im_conversation_map m
     JOIN conversation c ON c.id = m.conversation_id
     WHERE m.connector_id = ? AND m.external_user = ?
       AND c.user_id = ?
       AND c.deleted_at IS NULL
       AND c.archived_at IS NULL`,
  ).get(connectorId, externalUser, userId) as CurrentConversation | undefined;
  return row?.id ? {
    id: String(row.id),
    title: String(row.title || '未命名会话'),
    platform_id: row.platform_id || null,
    model_id: row.model_id || null,
    space_id: row.space_id || null,
  } : null;
}

function accessibleModels(userId: string, limit = 20): AccessibleModel[] {
  const rows = db.prepare(
    `SELECT m.id, m.platform_id, m.model_id, m.alias
     FROM model m
     JOIN platform p ON p.id = m.platform_id
     WHERE COALESCE(m.enabled, 1) = 1
       AND COALESCE(m.visible, 1) = 1
       AND COALESCE(p.llm_enabled, 1) = 1
       AND (m.user_id = ? OR m.is_public = 1 OR p.user_id = ? OR p.is_public = 1
         OR ${aclExistsSql('model', 'm.id')})
     ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at ASC
     LIMIT ?`,
  ).all(userId, userId, userId, userId, userId, Math.min(Math.max(limit, 1), 50)) as any[];
  return rows.map((row) => ({
    id: String(row.id),
    platformId: String(row.platform_id),
    modelId: String(row.model_id),
    label: trimLabel(row.alias || row.model_id || row.id),
  }));
}

function accessibleSpaces(userId: string, limit = 20): AccessibleSpace[] {
  return (db.prepare(
    `SELECT id, name FROM space
     WHERE user_id = ?
     ORDER BY sort_order ASC, created_at ASC
     LIMIT ?`,
  ).all(userId, Math.min(Math.max(limit, 1), 50)) as any[]).map((row) => ({
    id: String(row.id),
    name: trimLabel(row.name || row.id),
  }));
}

function modelName(value: string | null): string {
  if (!value) return '跟随默认';
  const row = db.prepare(
    'SELECT alias, model_id FROM model WHERE id = ? LIMIT 1',
  ).get(value) as { alias?: string; model_id?: string } | undefined;
  return trimLabel(row?.alias || row?.model_id || value);
}

function spaceName(value: string | null): string {
  if (!value) return '未绑定';
  const row = db.prepare('SELECT name FROM space WHERE id = ? LIMIT 1').get(value) as
    | { name?: string }
    | undefined;
  return trimLabel(row?.name || value);
}

export function renderImCommandMenu(): string {
  return [
    '【言智机器人】',
    '/new [名称] 新建会话',
    '/session 查看或切换会话',
    '/workspace 查看或切换工作区',
    '/models 查看可用模型',
    '/model 切换模型',
    '/stop 停止当前任务',
    '/steer <补充内容> 向当前任务追加指令',
    '/help 查看完整说明',
  ].join('\n');
}

function renderHelp(isGroup: boolean): string {
  return [
    renderImCommandMenu(),
    '',
    isGroup
      ? '群聊只展示当前会话与当前模型；切换会话、工作区或模型请私聊机器人。'
      : '会话、工作区和模型命令可附带编号，例如 /session 2、/workspace 1、/model 3。',
    '所有命令都会校验身份、命令权限和资源归属。',
  ].join('\n');
}

function buildCommandCard(provider: ImPlatform, title: string, text: string): Record<string, any> | undefined {
  if (provider !== 'feishu') return undefined;
  return {
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: title },
    },
    elements: [
      { tag: 'markdown', content: text },
    ],
  };
}

function result(input: ImCommandInput, reply: string, ok = true, title?: string): ImCommandResult {
  const cardTitle = title || (input.isGroup ? '言智机器人' : '言智');
  return {
    handled: true,
    ok,
    reply,
    card: buildCommandCard(input.provider, cardTitle, reply),
  };
}

function currentOrError(input: ImCommandInput): CurrentConversation | ImCommandResult {
  const conversation = currentConversation(input.userId, input.connectorId, input.externalUser);
  if (conversation) return conversation;
  return result(input, '当前身份还没有可访问的会话。发送 /new 新建一个。', false);
}

function isCommandResult(value: CurrentConversation | ImCommandResult): value is ImCommandResult {
  return 'handled' in value;
}

export function executeImCommand(input: ImCommandInput): ImCommandResult {
  const command = parseImCommand(input.text);
  if (!command) {
    return result(input, '未识别到命令。', false);
  }
  if (!isImCommandAllowed(input.policy, command.name)) {
    return result(input, '当前身份没有执行该命令的权限。', false, '命令受限');
  }

  if (command.name === 'unknown') {
    return result(input, '未知命令。发送 /help 查看可用命令。', false);
  }
  if (command.name === 'menu') {
    return result(input, renderImCommandMenu(), true, '命令菜单');
  }
  if (command.name === 'help') {
    return result(input, renderHelp(input.isGroup), true, '命令帮助');
  }
  if (command.name === 'new') {
    return result(input, '新会话命令由机器人入站流程创建。', false);
  }

  const conversation = currentOrError(input);
  if (isCommandResult(conversation)) return conversation;

  if (command.name === 'session') {
    if (input.isGroup) {
      return result(
        input,
        `群聊仅使用当前会话：${trimLabel(conversation.title)}。切换到其他会话请私聊机器人。`,
      );
    }
    if (!command.args) {
      const sessions = listImSessions(input.userId, input.connectorId, input.externalUser, 12);
      const lines = sessions.map((item, index) => `${index + 1}. ${item.active ? '当前 · ' : ''}${trimLabel(item.title)}`);
      return result(
        input,
        ['【会话】', ...lines, '发送 /session <编号> 切换。'].join('\n'),
        true,
        '会话列表',
      );
    }
    const switched = switchImSession(
      input.userId,
      input.connectorId,
      input.externalUser,
      command.args,
    );
    return switched
      ? result(input, `已切换到会话：${trimLabel(switched.title)}。`, true, '会话已切换')
      : result(input, '没有找到当前身份可切换的会话。', false);
  }

  if (command.name === 'workspace') {
    if (input.isGroup) {
      return result(
        input,
        `群聊仅使用当前工作区：${spaceName(conversation.space_id)}。切换工作区请私聊机器人。`,
      );
    }
    const spaces = accessibleSpaces(input.userId, 12);
    if (!command.args) {
      const active = spaces.find((space) => space.id === conversation.space_id);
      const lines = spaces.map((space, index) =>
        `${index + 1}. ${space.id === conversation.space_id ? '当前 · ' : ''}${space.name}`,
      );
      return result(
        input,
        [
          `【工作区】当前：${active?.name || spaceName(conversation.space_id)}`,
          ...lines,
          '发送 /workspace <编号> 切换，发送 /workspace 0 解除绑定。',
        ].join('\n'),
        true,
        '工作区',
      );
    }
    if (command.args === '0' || /^(none|off|解除)$/i.test(command.args)) {
      db.prepare('UPDATE conversation SET space_id = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(Date.now(), conversation.id, input.userId);
      return result(input, '已解除当前会话的工作区绑定。', true, '工作区已更新');
    }
    const selected = spaces.find((space, index) =>
      String(index + 1) === command.args || space.id === command.args,
    );
    if (!selected) return result(input, '工作区不存在或无权使用。', false);
    db.prepare('UPDATE conversation SET space_id = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(selected.id, Date.now(), conversation.id, input.userId);
    return result(input, `已切换到工作区：${selected.name}。`, true, '工作区已切换');
  }

  if (command.name === 'models' || command.name === 'model') {
    const models = accessibleModels(input.userId, 20);
    if (input.isGroup) {
      return result(
        input,
        `群聊仅显示当前模型：${modelName(conversation.model_id)}。查看或切换模型请私聊机器人。`,
      );
    }
    if (command.name === 'models') {
      const lines = models.map((model, index) =>
        `${index + 1}. ${model.id === conversation.model_id ? '当前 · ' : ''}${model.label}`,
      );
      return result(
        input,
        [`【模型】当前：${modelName(conversation.model_id)}`, ...lines, '发送 /model <编号> 切换。']
          .join('\n'),
        true,
        '可用模型',
      );
    }
    if (!command.args) {
      return result(input, `当前模型：${modelName(conversation.model_id)}。发送 /models 查看可用模型。`);
    }
    const selected = models.find((model, index) =>
      String(index + 1) === command.args || model.id === command.args || model.modelId === command.args,
    );
    if (!selected) return result(input, '模型不存在或无权使用。', false);
    db.prepare(
      `UPDATE conversation
       SET platform_id = ?, model_id = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(selected.platformId, selected.id, Date.now(), conversation.id, input.userId);
    return result(input, `已切换到模型：${selected.label}。`, true, '模型已切换');
  }

  if (command.name === 'stop') {
    const taskId = findRunningTaskId(conversation.id, input.userId);
    if (!taskId) return result(input, '当前会话没有正在运行的任务。', false);
    abortTask(taskId);
    return result(input, '已停止当前会话的任务。', true, '任务已停止');
  }

  if (command.name === 'steer') {
    if (!command.args) return result(input, '请在 /steer 后补充要加入当前任务的内容。', false);
    const injected = injectUserMessage(
      conversation.id,
      command.args,
      input.userId,
      input.clientMsgId ? `im:${input.clientMsgId}` : undefined,
    );
    return injected.status === 'injected'
      ? result(input, '补充指令已提交，将在当前任务的下一个边界生效。', true, '补充指令已提交')
      : result(input, '当前会话没有可追加指令的运行中任务。', false);
  }

  return result(input, '命令暂不可用。', false);
}
