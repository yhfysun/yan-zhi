import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CHAT_INPUT = readFileSync(resolve(__dirname, 'ChatInputArea.vue'), 'utf8');

describe('说话即成稿的前端契约', () => {
  it('★ 默认关闭（enabled:false）——不静默改变现有语音行为', () => {
    expect(CHAT_INPUT).toMatch(/voicePolish[\s\S]{0,200}enabled: false/);
  });

  it('先同步插入原文，再异步整理（不等润色，避免文字跳位）', () => {
    expect(CHAT_INPUT).toMatch(/input\.value = prefix \+ text;\s*\n\s*ElMessage\.success\('已填入输入框[\s\S]{0,120}polishRecognizedText\(prefix, text\)/);
  });

  it('替换前必须校验整段仍是「前缀 + 原始识别文本」，用户动过就放弃', () => {
    expect(CHAT_INPUT).toContain("String(input.value || '') !== prefix + raw");
    expect(CHAT_INPUT).toContain('输入框内容已被修改，未自动替换整理稿');
  });

  it('接口失败/无结果时直接 return，绝不吞掉已插入的文字', () => {
    expect(CHAT_INPUT).toMatch(/if \(r && 'error' in r\) return;/);
    expect(CHAT_INPUT).toMatch(/if \(!out\?\.ok \|\| !out\.text \|\| out\.text === raw\) return;/);
  });

  it('设置从后端惰性读取，且在语音链路里被触发', () => {
    expect(CHAT_INPUT).toContain('async function ensureVoicePolishSettings');
    expect(CHAT_INPUT).toMatch(/runNativeVoice[\s\S]{0,160}void ensureVoicePolishSettings\(\)/);
  });

  it('成稿开关与场景选择在 UI 上可见，并说明替换策略', () => {
    expect(CHAT_INPUT).toContain('说话即成稿');
    expect(CHAT_INPUT).toContain('v-model="voicePolish.enabled"');
    expect(CHAT_INPUT).toContain('v-model="voicePolish.scene"');
    expect(CHAT_INPUT).toContain('你动过就不再覆盖');
  });

  it('只走后端 /voice/polish，不在前端直连任何第三方模型出口（红线 4）', () => {
    expect(CHAT_INPUT).toContain("'/voice/polish'");
    expect(CHAT_INPUT).not.toMatch(/fetch\(['"`]https?:\/\//);
  });
});

describe('选区原地改写契约', () => {
  it('选区长度有上下界（太短没意义，太长不烧 token）', () => {
    expect(CHAT_INPUT).toContain('const REWRITE_MIN = 2');
    expect(CHAT_INPUT).toContain('const REWRITE_MAX = 2000');
    expect(CHAT_INPUT).toMatch(/len >= REWRITE_MIN && len <= REWRITE_MAX/);
  });

  it('浮标只在有选区时出现，且不被 mousedown 清掉选区', () => {
    expect(CHAT_INPUT).toContain('v-if="selRewrite.active"');
    expect(CHAT_INPUT).toContain('@mousedown.prevent');
    expect(CHAT_INPUT).toContain('@mouseup="trackSelection"');
  });

  it('★ 写回前二次校验选区未变（请求期间用户可能又动了）', () => {
    expect(CHAT_INPUT).toMatch(/slice\(selRewrite\.start, selRewrite\.end\) !== target/);
    expect(CHAT_INPUT).toContain('选区内容已变化，未改写');
  });

  it('Ctrl+Z 只在「当前值就是我们改写后的值」时接管，否则放行原生撤销', () => {
    expect(CHAT_INPUT).toMatch(/if \(!top \|\| String\(input\.value \|\| ''\) !== top\.after\) return;/);
    expect(CHAT_INPUT).toContain('@keydown.z.ctrl="onUndoRewrite"');
    expect(CHAT_INPUT).toContain('REWRITE_UNDO_CAP = 20');
  });

  it('改写失败/无结果时给出可读提示，不静默', () => {
    expect(CHAT_INPUT).toMatch(/ElMessage\.error\(\(r as \{ error: string \}\)\.error \|\| '改写失败'\)/);
    expect(CHAT_INPUT).toContain('没有可用的改写结果');
  });
});
