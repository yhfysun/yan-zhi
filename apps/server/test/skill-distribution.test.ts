import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { db } from '../src/db.js';
import { serverState } from '../src/state.js';
import {
  distributeSkill,
  getDistributionSettings,
  grantTarget,
  listDistributions,
  listTargetStatuses,
  revokeDistribution,
  revokeTarget,
  saveDistributionSettings,
} from '../src/services/skill-distribution.js';
import { AGENTS_BLOCK_BEGIN, AGENTS_BLOCK_END } from '../src/services/skill-targets.js';

// ★ 必须用 guest：非 guest 的本机用户有效工作目录是各自的沙箱根
//   （effectiveProjectRoot 的既有口径），测试里 serverState.workspaceDir 不会被采信。
const USER = 'guest';
let projectRoot = '';
let skillId = '';

function seedSkill(over: Partial<{ name: string; body: string; description: string; files: unknown[] }> = {}) {
  const id = uuid();
  db.prepare(
    'INSERT INTO skill (id, user_id, name, description, triggers_json, body, category, files_json, author, enabled, installs, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)',
  ).run(
    id,
    USER,
    over.name || '分发测试技能',
    '用于验证出向分发的描述',
    JSON.stringify(['审查']),
    over.body || '# 正文\n\n第一段。',
    'test',
    JSON.stringify(over.files || [{ path: 'references/附录.md', content: '附录正文' }]),
    'yan-zhi',
    Date.now(),
  );
  return id;
}

beforeEach(() => {
  // skill.user_id 有外键到 user(id) ⇒ 测试用户必须先存在
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(USER, USER, '分发测试用户', 'x', Date.now());
  projectRoot = mkdtempSync(path.join(os.tmpdir(), 'yz-dist-'));
  serverState.workspaceDir = projectRoot;
  skillId = seedSkill();
  saveDistributionSettings(USER, { enabled: true, grantedTargets: [] });
});

afterEach(() => {
  db.prepare('DELETE FROM skill WHERE id = ?').run(skillId);
  db.prepare('DELETE FROM skill_distribution WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM app_config WHERE key = ?').run(`skill_distribution.settings:${USER}`);
  delete process.env.YZ_EXECUTION_PROFILE;
});

describe('skill-distribution：闸门', () => {
  it('总开关关闭时直接拒绝，不产生任何文件', async () => {
    saveDistributionSettings(USER, { enabled: false });
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('未开启');
    expect(existsSync(path.join(projectRoot, '.cursor'))).toBe(false);
  });

  it('未授权目标 → error，且磁盘上没有任何写入', async () => {
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.items[0].status).toBe('error');
    expect(r.items[0].message).toContain('尚未授权');
    expect(existsSync(path.join(projectRoot, '.cursor'))).toBe(false);
  });

  it('授权根与当前解析根不一致时必须重新授权（不开同前缀豁免）', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, 'elsewhere'));
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.items[0].status).toBe('error');
    expect(r.items[0].message).toContain('重新授权');
  });

  it('网络版（hosted profile）一律拒绝写宿主机', async () => {
    process.env.YZ_EXECUTION_PROFILE = 'hosted';
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('网络版');
    expect(existsSync(path.join(projectRoot, '.cursor'))).toBe(false);
  });

  it('不存在的 skillId → 明确报错，不写盘', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    const r = await distributeSkill(USER, { skillId: 'no-such-skill', targetIds: ['cursor-project'] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('Skill 不存在');
  });
});

describe('skill-distribution：cursor-project 写入与幂等', () => {
  const mdcPath = () => path.join(projectRoot, '.cursor', 'rules', '分发测试技能.mdc');

  it('首次分发创建目录与 .mdc，内容含 frontmatter 与内联附录', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.items[0].status).toBe('written');
    expect(existsSync(mdcPath())).toBe(true);
    const text = readFileSync(mdcPath(), 'utf-8');
    expect(text.startsWith('---\n')).toBe(true);
    expect(text).toContain('alwaysApply: false');
    expect(text).toContain('# 正文');
    expect(text).toContain('## 附：references/附录.md');
  });

  it('重复分发是幂等的：状态 unchanged，mtime 不变', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    const before = statSync(mdcPath()).mtimeMs;
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.items[0].status).toBe('unchanged');
    expect(statSync(mdcPath()).mtimeMs).toBe(before);
  });

  it('我们写过的文件被手改后，再分发会按 DB 刷新（覆盖自己拥有的那份）', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    writeFileSync(mdcPath(), '用户手改的内容\n', 'utf-8');
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.items[0].status).toBe('written');
    expect(readFileSync(mdcPath(), 'utf-8')).toContain('# 正文');
  });

  it('不是我们写的同名文件 → conflict，磁盘内容一字不动', async () => {
    const root = path.join(projectRoot, '.cursor', 'rules');
    mkdirSync(root, { recursive: true });
    const target = path.join(root, '分发测试技能.mdc');
    writeFileSync(target, '别人的规则，别覆盖\n', 'utf-8');
    grantTarget(USER, 'cursor-project', root);
    const r = await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    expect(r.items[0].status).toBe('conflict');
    expect(readFileSync(target, 'utf-8')).toBe('别人的规则，别覆盖\n');
  });

  it('撤销分发删除自己写的文件并清掉记录', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    const r = await revokeDistribution(USER, { skillId });
    expect(r.items.some((i) => i.status === 'written')).toBe(true);
    expect(existsSync(mdcPath())).toBe(false);
    expect(listDistributions(USER, skillId).filter((x) => x.target_id === 'cursor-project')).toHaveLength(0);
  });

  it('撤销时文件已被手改 → 保留不删（撤销不等于我说啥都删）', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    writeFileSync(mdcPath(), '改过了\n', 'utf-8');
    const r = await revokeDistribution(USER, { skillId });
    expect(r.items[0].status).toBe('conflict');
    expect(existsSync(mdcPath())).toBe(true);
    expect(readFileSync(mdcPath(), 'utf-8')).toBe('改过了\n');
  });
});

describe('skill-distribution：AGENTS.md 哨兵块', () => {
  const agentsPath = () => path.join(projectRoot, 'AGENTS.md');

  it('文件不存在时创建，内容只有我们的块', async () => {
    grantTarget(USER, 'agents-block', projectRoot);
    const r = await distributeSkill(USER, { skillId, targetIds: ['agents-block'] });
    expect(r.items[0].status).toBe('written');
    const text = readFileSync(agentsPath(), 'utf-8');
    expect(text).toContain(AGENTS_BLOCK_BEGIN('分发测试技能'));
    expect(text).toContain('# 正文');
  });

  it('已有用户内容时只追加，并留下 .yan-zhi.bak 备份', async () => {
    writeFileSync(agentsPath(), '# 我的项目\n\n原始规则。\n', 'utf-8');
    grantTarget(USER, 'agents-block', projectRoot);
    await distributeSkill(USER, { skillId, targetIds: ['agents-block'] });
    const text = readFileSync(agentsPath(), 'utf-8');
    expect(text).toContain('原始规则。');
    expect(text).toContain(AGENTS_BLOCK_BEGIN('分发测试技能'));
    expect(existsSync(`${agentsPath()}.yan-zhi.bak`)).toBe(true);
    expect(readFileSync(`${agentsPath()}.yan-zhi.bak`, 'utf-8')).toBe('# 我的项目\n\n原始规则。\n');
  });

  it('改 DB 正文后重分发：只替换自己那段，别人加的段落不动', async () => {
    writeFileSync(agentsPath(), '# 项目\n\n同事的规则。\n', 'utf-8');
    grantTarget(USER, 'agents-block', projectRoot);
    await distributeSkill(USER, { skillId, targetIds: ['agents-block'] });
    // 用户在块外补一段
    writeFileSync(agentsPath(), readFileSync(agentsPath(), 'utf-8').replace(AGENTS_BLOCK_END('分发测试技能'), `${AGENTS_BLOCK_END('分发测试技能')}\n\n后加的一段。\n`), 'utf-8');
    db.prepare('UPDATE skill SET body = ? WHERE id = ?').run('# 新正文\n\n换内容了。', skillId);
    const r = await distributeSkill(USER, { skillId, targetIds: ['agents-block'] });
    expect(r.items[0].status).toBe('written');
    const text = readFileSync(agentsPath(), 'utf-8');
    expect(text).toContain('# 新正文');
    expect(text).not.toContain('# 正文');
    expect(text).toContain('同事的规则。');
    expect(text).toContain('后加的一段。');
  });

  it('撤销只摘自己的块，用户内容保留', async () => {
    writeFileSync(agentsPath(), '# 项目\n\n要留下的内容。\n', 'utf-8');
    grantTarget(USER, 'agents-block', projectRoot);
    await distributeSkill(USER, { skillId, targetIds: ['agents-block'] });
    const r = await revokeDistribution(USER, { skillId });
    expect(r.items[0].status).toBe('written');
    const text = readFileSync(agentsPath(), 'utf-8');
    expect(text).toContain('要留下的内容。');
    expect(text).not.toContain('yanzhi:skill');
    expect(existsSync(agentsPath())).toBe(true);
  });
  it('两个技能写同一个 AGENTS.md 时各自一段，互不覆盖（哨兵按技能名隔离）', async () => {
    const otherId = seedSkill({ name: '另一个技能', body: '# 另一个正文' });
    writeFileSync(agentsPath(), '# 项目\n\n原始规则。\n', 'utf-8');
    grantTarget(USER, 'agents-block', projectRoot);
    await distributeSkill(USER, { skillId, targetIds: ['agents-block'] });
    const r = await distributeSkill(USER, { skillId: otherId, targetIds: ['agents-block'] });
    expect(r.items[0].status).toBe('written');
    const text = readFileSync(agentsPath(), 'utf-8');
    expect(text).toContain(AGENTS_BLOCK_BEGIN('分发测试技能'));
    expect(text).toContain(AGENTS_BLOCK_BEGIN('另一个技能'));
    expect(text).toContain('# 正文');
    expect(text).toContain('# 另一个正文');
    expect(text).toContain('原始规则。');
    // 附录在**单个技能段落内**只应出现一次（曾因二次摊平在同一段里重复）
    const own = text.slice(text.indexOf(AGENTS_BLOCK_BEGIN('分发测试技能')), text.indexOf(AGENTS_BLOCK_END('分发测试技能')));
    expect(own.split('## 附：references/附录.md').length - 1).toBe(1);
    await revokeDistribution(USER, { skillId });
    const after = readFileSync(agentsPath(), 'utf-8');
    expect(after).not.toContain(AGENTS_BLOCK_BEGIN('分发测试技能'));
    expect(after).toContain(AGENTS_BLOCK_BEGIN('另一个技能'));
    expect(after).toContain('原始规则。');
    db.prepare('DELETE FROM skill WHERE id = ?').run(otherId);
  });
});

describe('skill-distribution：授权与状态查询', () => {
  it('grant 写入 app_config，revoke 只收回授权、不删已分发文件（红线 2）', async () => {
    const root = path.join(projectRoot, '.cursor', 'rules');
    grantTarget(USER, 'cursor-project', root);
    await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    const mdc = path.join(root, '分发测试技能.mdc');
    expect(existsSync(mdc)).toBe(true);
    revokeTarget(USER, 'cursor-project');
    expect(getDistributionSettings(USER).grantedTargets.find((g) => g.id === 'cursor-project')).toBeUndefined();
    expect(existsSync(mdc)).toBe(true);
  });

  it('listTargetStatuses：授权且根一致才 writable', () => {
    const root = path.join(projectRoot, '.cursor', 'rules');
    grantTarget(USER, 'cursor-project', root);
    const st = listTargetStatuses(USER);
    expect(st.find((t) => t.id === 'cursor-project')?.writable).toBe(true);
    expect(st.find((t) => t.id === 'agents-block')?.writable).toBe(false);
  });

  it('分发记录按 (skill,target,文件) 逐行入库，可供 UI 显示状态', async () => {
    grantTarget(USER, 'cursor-project', path.join(projectRoot, '.cursor', 'rules'));
    await distributeSkill(USER, { skillId, targetIds: ['cursor-project'] });
    const rows = listDistributions(USER, skillId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].abs_path.endsWith('.mdc')).toBe(true);
    expect(rows[0].mode).toBe('copy');
    expect(rows[0].content_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
