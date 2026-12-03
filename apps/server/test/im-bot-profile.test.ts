import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  ensureImBotProfile,
  resolveImBotExecution,
  updateImBotProfile,
} from '../src/services/im-bot-profile';
import { resolveImConversationForInbound } from '../src/services/im';

function seedUser() {
  const userId = `user_${randomUUID()}`;
  db.prepare(
    'INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(userId, userId, 'x', Date.now());
  return userId;
}

function seedConnector(userId: string) {
  const connectorId = `connector_${randomUUID()}`;
  db.prepare(
    `INSERT INTO im_connector (id, user_id, provider, name, config_json, enabled, created_at, updated_at)
     VALUES (?, ?, 'feishu', '测试机器人', '{}', 1, ?, ?)`,
  ).run(connectorId, userId, Date.now(), Date.now());
  return connectorId;
}

function seedAgent(userId: string, kind: 'main' | 'sub' = 'main', type = 'harness') {
  const agentId = `agent_${randomUUID()}`;
  db.prepare(
    `INSERT INTO agent (
       id, user_id, name, description, system_prompt, type, builtin_tool_ids,
       sub_agent_ids, skill_ids, agent_kind, is_public, created_at, updated_at
     ) VALUES (?, ?, ?, '', '', ?, '[]', '[]', '[]', ?, 0, ?, ?)`,
  ).run(agentId, userId, `智能体 ${agentId.slice(-4)}`, type, kind, Date.now(), Date.now());
  return agentId;
}

function seedModel(userId: string) {
  const platformId = `platform_${randomUUID()}`;
  const modelId = `model_${randomUUID()}`;
  db.prepare(
    `INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, created_at)
     VALUES (?, ?, '测试平台', 'openai', 'https://example.test', '', '{}', 1, 0, ?)`,
  ).run(platformId, userId, Date.now());
  db.prepare(
    `INSERT INTO model (
       id, platform_id, user_id, model_id, alias, type, enabled, visible, is_default, created_at
     ) VALUES (?, ?, ?, 'test-model', '测试模型', 'llm', 1, 1, 1, ?)`,
  ).run(modelId, platformId, userId, Date.now());
  return { platformId, modelId };
}

function seedSpace(userId: string) {
  const spaceId = `space_${randomUUID()}`;
  db.prepare(
    `INSERT INTO space (id, user_id, name, dir_path, created_at, updated_at)
     VALUES (?, ?, '测试工作区', 'D:/workspace/test', ?, ?)`,
  ).run(spaceId, userId, Date.now(), Date.now());
  return spaceId;
}

describe('IM 机器人执行配置', () => {
  let userId = '';

  beforeEach(() => {
    userId = seedUser();
  });

  afterEach(() => {
    db.prepare(
      `DELETE FROM im_conversation_map
       WHERE connector_id IN (SELECT id FROM im_connector WHERE user_id = ?)
          OR conversation_id IN (SELECT id FROM conversation WHERE user_id = ?)`,
    ).run(userId, userId);
    db.prepare('DELETE FROM conversation WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_bot_profile WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM space WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM agent WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('为已有连接器补出安全的默认执行配置', () => {
    const connectorId = seedConnector(userId);
    const profile = ensureImBotProfile(userId, connectorId);

    expect(profile).toMatchObject({
      connectorId,
      mode: 'office',
      agentId: 'a_default_assistant',
      permissionMode: 'readonly',
      messagePolicy: 'queue',
    });
  });

  it('保存模式、智能体、模型、工作区和权限档位', () => {
    const connectorId = seedConnector(userId);
    const agentId = seedAgent(userId);
    const { platformId, modelId } = seedModel(userId);
    const spaceId = seedSpace(userId);

    const saved = updateImBotProfile(userId, connectorId, {
      mode: 'dev',
      agentId,
      platformId,
      modelId,
      spaceId,
      permissionMode: 'default',
      reasoningEffort: 'high',
      messagePolicy: 'steer',
    });

    expect(saved).toMatchObject({
      mode: 'dev',
      agentId,
      platformId,
      modelId,
      spaceId,
      permissionMode: 'default',
      reasoningEffort: 'high',
      messagePolicy: 'steer',
    });
  });

  it('拒绝未知模式并保留原配置', () => {
    const connectorId = seedConnector(userId);
    ensureImBotProfile(userId, connectorId);

    expect(() => updateImBotProfile(userId, connectorId, { mode: 'unknown-mode' }))
      .toThrow(/模式/);
    expect(ensureImBotProfile(userId, connectorId).mode).toBe('office');
  });

  it('拒绝子智能体和 workflow 智能体', () => {
    const connectorId = seedConnector(userId);
    const subAgentId = seedAgent(userId, 'sub');
    const workflowAgentId = seedAgent(userId, 'main', 'workflow');

    expect(() => updateImBotProfile(userId, connectorId, { agentId: subAgentId }))
      .toThrow(/子智能体|workflow/);
    expect(() => updateImBotProfile(userId, connectorId, { agentId: workflowAgentId }))
      .toThrow(/workflow|工作流/);
  });

  it('运行时解析优先使用已保存模型，否则回落到用户默认模型', () => {
    const connectorId = seedConnector(userId);
    const agentId = seedAgent(userId);
    const { platformId, modelId } = seedModel(userId);
    const profile = updateImBotProfile(userId, connectorId, {
      mode: 'dev',
      agentId,
      platformId,
      modelId,
    });

    expect(resolveImBotExecution(userId, profile)).toMatchObject({
      mode: 'dev',
      agentId,
      platformId,
      modelId,
    });
  });

  it('新 IM 会话按执行配置落模式、智能体和权限，旧会话保持快照', () => {
    const connectorId = seedConnector(userId);
    const agentId = seedAgent(userId);
    const { platformId, modelId } = seedModel(userId);
    const spaceId = seedSpace(userId);
    const profile = updateImBotProfile(userId, connectorId, {
      mode: 'dev',
      agentId,
      platformId,
      modelId,
      spaceId,
      permissionMode: 'default',
    });

    const first = resolveImConversationForInbound(
      connectorId,
      'external-user-1',
      userId,
      '开发任务',
      profile,
    );
    const row = db.prepare('SELECT * FROM conversation WHERE id = ?').get(first.conversationId) as any;
    expect(row).toMatchObject({
      agent_id: agentId,
      platform_id: platformId,
      model_id: modelId,
      space_id: spaceId,
      permission_mode: 'default',
      mode: 'dev',
    });

    const second = resolveImConversationForInbound(
      connectorId,
      'external-user-1',
      userId,
      '继续开发',
      profile,
    );
    expect(second.conversationId).toBe(first.conversationId);
    expect(second.execution).toMatchObject({
      mode: 'dev',
      agentId,
      platformId,
      modelId,
      spaceId,
      permissionMode: 'default',
    });
  });

  it('/new 的底层强制新会话会更新 IM 映射并使用最新配置', () => {
    const connectorId = seedConnector(userId);
    const devAgentId = seedAgent(userId);
    const opsAgentId = seedAgent(userId);
    const { platformId, modelId } = seedModel(userId);
    const spaceId = seedSpace(userId);

    const devProfile = updateImBotProfile(userId, connectorId, {
      mode: 'dev',
      agentId: devAgentId,
      platformId,
      modelId,
      spaceId,
    });
    const first = resolveImConversationForInbound(
      connectorId,
      'external-user-2',
      userId,
      '开发任务',
      devProfile,
    );

    const opsProfile = updateImBotProfile(userId, connectorId, {
      mode: 'ops',
      agentId: opsAgentId,
    });
    const second = resolveImConversationForInbound(
      connectorId,
      'external-user-2',
      userId,
      '运维任务',
      opsProfile,
      true,
    );

    expect(second.conversationId).not.toBe(first.conversationId);
    const mapped = db.prepare(
      'SELECT conversation_id FROM im_conversation_map WHERE connector_id = ? AND external_user = ?',
    ).get(connectorId, 'external-user-2') as any;
    expect(mapped.conversation_id).toBe(second.conversationId);
    expect(db.prepare('SELECT mode, agent_id FROM conversation WHERE id = ?').get(second.conversationId))
      .toMatchObject({ mode: 'ops', agent_id: opsAgentId });
  });
});
