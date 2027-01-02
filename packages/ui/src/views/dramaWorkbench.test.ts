// AI 导演独立工作台守门（2026-12-02）。
// 钉住「导演是 /director 独立模式，不再寄生在剪辑浮层」的结构契约与真实派发链路。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = readFileSync(resolve(__dirname, 'DramaWorkbench.vue'), 'utf8');
const MODES = readFileSync(resolve(__dirname, '../../../../build/modes.catalog.json'), 'utf8');
const PLUGINS = readFileSync(resolve(__dirname, '../../../../build/plugins.catalog.json'), 'utf8');
const GENERATED = readFileSync(resolve(__dirname, '../generated/build-modes.ts'), 'utf8');

describe('DramaWorkbench · 多媒体工作室独立模式', () => {
  it('模式面向多媒体工作室，AI 导演是团队专家而不是模式名', () => {
    expect(SRC).toContain('多媒体工作室');
    expect(SRC).toContain('多媒体制作人');
    expect(SRC).toContain("agentId: 'a_builtin_ai_director'");
    expect(SRC).toContain("agentId: 'a_builtin_media_producer'");
    expect(SRC).toContain('短剧 / 漫剧');
    expect(SRC).toContain('口播 / 解说');
    expect(SRC).toContain('视觉创作');
    expect(SRC).toContain('音频 / 配音');
    expect(SRC).toContain('视频 / 混剪');
    expect(SRC).toContain('MediaProjectRail');
  });

  it('独立视图直接承载制片台，不经剪辑浮层', () => {
    expect(SRC).toContain('<DramaProductionStudio');
    expect(SRC).not.toContain('ClipWorkbench');
    expect(SRC).not.toContain('<Teleport');
    expect(SRC).toContain("@close=\"router.push('/clip')\"");
  });

  it('★ 双模式：human 主区是制片台 + 右侧副导演；ai 主区是导演运行画布', () => {
    expect(SRC).toContain('leadOf(\'director\')');
    // 模式切换只在应用最顶层栏，工作台内不得再出现第二组特殊开关。
    expect(SRC).not.toContain('<WorkspaceModeSwitch');
    expect(SRC).toContain("v-show=\"lead === 'human'\"");
    expect(SRC).toContain('<DirectorRunCanvas');
    expect(SRC).toContain('<DirectorAssistantPanel');
    // 切换只换排布，不新建会话 / 不清消息
    expect(SRC).not.toContain('chat.store.conversations = []');
  });

  it('真实派发：创建短剧会话 → 登记制片队列 → 填入生产包 → 留在导演台切 AI 主导', () => {
    expect(SRC).toContain('taskType: \'short_drama\'');
    expect(SRC).toContain('source: \'drama-studio\'');
    expect(SRC).toContain('dramaProjectId: payload.projectId');
    expect(SRC).toContain("'/background-jobs/drama-production'");
    expect(SRC).toContain('queued.data?.job?.jobId');
    expect(SRC).toContain('chat.input.value = buildPrompt(payload, model.label)');
    expect(SRC).toContain('chat.send()');
    expect(SRC).not.toContain("name: 'chat-detail'");
    expect(SRC).toContain("setLead('director', 'ai')");
  });

  it('单镜视频与逐镜重试都携带镜头 id 与来源元数据', () => {
    expect(SRC).toContain('dramaShotId: payload.targetShotId');
    expect(SRC).toContain('dramaShotId: payload.retryShotId');
    expect(SRC).toContain('targetShotId: payload.targetShotId');
    expect(SRC).toContain('retryShotId: payload.retryShotId');
  });

  it('生产包 prompt 明确不得伪造生成结果', () => {
    expect(SRC).toContain('不得伪造生成成功、文件路径或模型输出');
    expect(SRC).toContain('${payload.productionPack}');
    expect(SRC).toContain('firstFrame');
  });

  it('模式目录 / 插件目录 / 生成表三处都声明 director', () => {
    expect(MODES).toContain('"director":');
    expect(MODES).toContain('"route": "/director"');
    expect(MODES).toContain('"pluginId": "director-mode"');
    expect(PLUGINS).toContain('"director-mode":');
    expect(PLUGINS).toContain('"modeKey": "director"');
    expect(GENERATED).toContain("key: \"director\"");
    expect(GENERATED).toContain("\"director\": () => import('../views/DramaWorkbench.vue')");
  });
});
