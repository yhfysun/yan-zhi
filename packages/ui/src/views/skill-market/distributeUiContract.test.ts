import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const VIEW = readFileSync(resolve(__dirname, 'LocalSkillMarket.vue'), 'utf8');
const DIALOG = readFileSync(resolve(__dirname, '../../components/skill-market/SkillDistributeDialog.vue'), 'utf8');

describe('Skill 出向分发 UI 契约', () => {
  it('技能卡片有「分发到编辑器」入口并打开弹窗', () => {
    expect(VIEW).toContain('分发到编辑器');
    expect(VIEW).toContain('openDistribute(s)');
    expect(VIEW).toContain('<SkillDistributeDialog');
  });

  it('工具栏有批量分发入口，且批量走的是同一个 apply 端点（不加后端批量面）', () => {
    expect(VIEW).toContain('distributeAll');
    expect(VIEW).toContain("'/skill-distribution/apply'");
  });

  it('批量分发前必须二次确认', () => {
    expect(VIEW).toMatch(/distributeAll[\s\S]{0,2000}ElMessageBox\.confirm/);
  });

  it('弹窗只在「已授权且可用」的目标上允许勾选', () => {
    expect(DIALOG).toContain(':disabled="!enabled || !t.available || !t.writable"');
    expect(DIALOG).toContain('/skill-distribution/grant');
    expect(DIALOG).toContain('/skill-distribution/targets');
  });

  it('★ 明说「关开关/收回授权不删已分发文件」，删除只走显式撤销（红线 2）', () => {
    expect(DIALOG).toContain('关闭开关也不会删除此前已分发的内容');
    expect(DIALOG).toContain('revokeOne');
    expect(DIALOG).toMatch(/method:\s*'DELETE'/);
  });

  it('项目级目标必须提示「会进 git」', () => {
    expect(DIALOG).toContain('属于仓库文件，会进 git');
  });

  it('本机权限不足（403）时给出可理解的说明，而不是空列表', () => {
    expect(DIALOG).toContain('e?.status !== 403');
    expect(DIALOG).toContain('该功能需要本机文件系统权限');
  });

  it('★ apiFetch 失败是返回值不是异常 —— 两个文件都必须先拆包成异常，否则会「静默失败 + 提示成功」', () => {
    for (const src of [DIALOG, VIEW]) {
      expect(src).toMatch(/if \(r && 'error' in r\)/);
      expect(src).toMatch(/throw err/);
    }
    // 业务调用点不得再直连 apiFetch（拆包助手内部那一处除外）
    const dialogCalls = (DIALOG.match(/await apiFetch</g) || []).length;
    expect(dialogCalls).toBe(1);
    expect(VIEW).not.toMatch(/await apiFetch<[^>]*>\('\/skill-distribution/);
  });

  it('★ 刷新状态必须保留上一次分发结果（真机验出：否则冲突/失败原因闪一下就没了）', () => {
    expect(DIALOG).toContain('async function load(opts: { keepResult?: boolean } = {})');
    expect(DIALOG).toContain('if (!opts.keepResult) result.value = [];');
    expect(DIALOG).toContain('await load({ keepResult: true })');
  });

  it('默认不猜授权状态：读取失败即显示错误，不静默渲染空目标', () => {
    expect(DIALOG).toMatch(/catch[\s\S]{0,300}loadError\.value/);
  });
});
