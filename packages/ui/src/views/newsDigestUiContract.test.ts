import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const VIEW = readFileSync(resolve(__dirname, 'News.vue'), 'utf8');
const DIALOG = readFileSync(resolve(__dirname, '../components/news/NewsDigestDialog.vue'), 'utf8');

describe('资讯订阅与日报 UI 契约', () => {
  it('资讯频道栏有「订阅」入口并打开弹窗', () => {
    expect(VIEW).toContain('digestOpen');
    expect(VIEW).toContain('<NewsDigestDialog');
    expect(VIEW).toContain('订阅');
  });

  it('★ 不新起服务端定时器：只提供手动生成，定时交给自动化工作台', () => {
    expect(DIALOG).toContain('/news/digest/generate');
    expect(DIALOG).toContain('自动化');
    expect(DIALOG).not.toMatch(/setInterval|setTimeout\([^)]*generate/i);
  });

  it('每条日报都显示可解释的进榜原因，而不是只给个分数', () => {
    expect(DIALOG).toContain('it.reasons');
    expect(DIALOG).toContain('nd-reasons');
  });

  it('未开启时给引导文案，不显示空列表冒充「今天没新闻」', () => {
    expect(DIALOG).toContain('日报未开启');
    expect(DIALOG).toContain('重新生成');
    expect(DIALOG).toMatch(/:disabled="!prefs\.enabled"/);
  });

  it('网络版被拒（403）时把真实原因显示出来，而不是静默空列表', () => {
    expect(DIALOG).toMatch(/e\?\.status === 403/);
    expect(DIALOG).toContain('sourceBlocked');
  });

  it('apiFetch 失败是返回值不是异常 ⇒ 必须拆包成异常', () => {
    expect(DIALOG).toMatch(/if \(r && 'error' in r\)/);
    expect(DIALOG).toMatch(/return \(r as \{ data: T \}\)\.data/);
  });

  it('★ 日报为空或结构不完整时不得让模板抛错打断整个弹窗渲染', () => {
    expect(DIALOG).toMatch(/v-if="digest\?\.stats"/);
    expect(DIALOG).toMatch(/!digest \|\| !digest\.sections\?\.length/);
  });

  it('添加源时明确 https 与内网限制（与后端 parseSourceInput 同口径）', () => {
    expect(DIALOG).toContain('必须 https，不能是内网地址');
    expect(DIALOG).toContain('/news/sources');
  });

  it('同义词组用「一行一组、组内逗号」的输入形态（与后端 normalizeKeywordGroups 对齐）', () => {
    expect(DIALOG).toContain('一行一组');
    expect(DIALOG).toMatch(/split\('\\n'\)/);
    expect(DIALOG).toMatch(/\[,，;；\]/);
  });

  it('LLM 兴趣词是显式开关，并说明会调用模型（红线 4）', () => {
    expect(DIALOG).toContain('会调用你配置的模型');
    expect(DIALOG).toContain('关闭时全程离线');
  });
});
