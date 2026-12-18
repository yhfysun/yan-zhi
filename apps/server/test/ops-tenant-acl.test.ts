import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeTools, opsShellModule } from '../src/plugins/ops-shell.js';
import type { McpCallResult } from '@yan-zhi/core';

function makeStorage() {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => {
      store.set(key, value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    },
  };
}

describe('ops-shell tenant ACL', () => {
  let storage: ReturnType<typeof makeStorage>;
  const previousAuthMode = process.env.YZ_AUTH_MODE;

  beforeEach(async () => {
    process.env.YZ_AUTH_MODE = 'multi';
    storage = makeStorage();
    const ctx = {
      id: 'ops-shell',
      log: () => {},
      adapter: {},
      config: {},
      registerTool: () => ({ dispose: () => {} }),
      registerBackendRoute: () => ({ dispose: () => {} }),
      registerWebSocket: () => ({ dispose: () => {} }),
      storage,
      emit: () => {},
      on: () => ({ dispose: () => {} }),
    };
    await opsShellModule.activate(ctx as never);
  });

  afterEach(() => {
    if (previousAuthMode === undefined) delete process.env.YZ_AUTH_MODE;
    else process.env.YZ_AUTH_MODE = previousAuthMode;
  });

  async function runTool(
    name: string,
    userId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const tool = makeTools().find((item) => item.name === name);
    if (!tool?.execute) throw new Error(`missing tool ${name}`);
    const result = await tool.execute(args, { userId }) as McpCallResult;
    return (result.content as Array<{ text?: string }>).map((item) => item.text || '').join('');
  }

  const connection = (id: string, ownerUserId?: string) => ({
    id,
    ownerUserId,
    type: 'ssh',
    name: `ssh-${id}`,
    host: '10.0.0.8',
    port: 22,
    username: 'ops',
    authType: 'password',
    secretEnc: 'ENC:x',
    tag: '测试',
    createdAt: 1,
  });

  it('connections are visible and mutable only to their owner', async () => {
    await storage.set('connections', [
      connection('alice-only', 'alice'),
      connection('bob-only', 'bob'),
      connection('legacy-unowned'),
    ]);

    const aliceView = await runTool('conn_list', 'alice', {});
    expect(aliceView).toContain('ssh-alice-only');
    expect(aliceView).not.toContain('ssh-bob-only');
    expect(aliceView).not.toContain('ssh-legacy-unowned');

    const bobView = await runTool('conn_list', 'bob', {});
    expect(bobView).toContain('ssh-bob-only');
    expect(bobView).not.toContain('ssh-alice-only');

    await expect(
      runTool('conn_delete', 'bob', { connection: 'ssh-alice-only' }),
    ).rejects.toThrow(/连接不存在/);
    const rows = await storage.get('connections') as Array<{ id: string }>;
    expect(rows.some((row) => row.id === 'alice-only')).toBe(true);
  });

  it('new resources are stamped with owner and never replace other tenants', async () => {
    await storage.set('connections', [connection('bob-only', 'bob')]);

    const created = await runTool('conn_create', 'alice', {
      name: 'alice-new',
      type: 'ssh',
      host: '10.0.0.9',
      username: 'ops',
      password: 'pw',
      tag: '测试',
    });
    expect(created).toContain('alice-new');

    const rows = await storage.get('connections') as Array<{
      id: string;
      name: string;
      ownerUserId?: string;
    }>;
    expect(rows.some((row) => row.name === 'ssh-bob-only' && row.ownerUserId === 'bob')).toBe(true);
    const mine = rows.find((row) => row.name === 'alice-new');
    expect(mine?.ownerUserId).toBe('alice');
  });
});
