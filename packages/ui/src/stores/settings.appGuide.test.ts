import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_GUIDE_DOCS, APP_GUIDE_VERSION } from '@yan-zhi/shared';

const SOURCE = readFileSync(resolve(__dirname, 'settings.ts'), 'utf8');

describe('内置应用使用说明', () => {
  it('覆盖当前产品主线和授权边界', () => {
    const allContent = APP_GUIDE_DOCS.map((doc) => doc.content).join('\n');
    for (const name of [
      '应用简介',
      '多模式工作台',
      '会话与聊天',
      '模型平台、本地模型与候选池',
      '知识库与内置应用说明',
      '游戏工作室',
      'AI 导演',
      '五维记忆',
      '智能体、Skill、工具与 MCP',
      'MCP 工具调用协议',
      '自动路由与智能体选择',
      '笔记中心',
      '资讯中心与行情',
      '学习模式与图书馆',
      '学习模式工具与沉浸步骤',
      '授权与许可',
      '常见问题与排查',
    ]) {
      expect(APP_GUIDE_DOCS.some((doc) => doc.name === name)).toBe(true);
    }
    // v5（2026-12-02）：同步 AI 导演、固定助手边界与游戏工作室新交互；版本号随文档内容升级
    expect(APP_GUIDE_VERSION).toBe(5);
    expect(allContent).toContain('游戏工作室');
    expect(allContent).toContain('AI 导演');
    expect(allContent).toContain('十一项产品模式');
    expect(allContent).toContain('移动端收敛为办公、店铺、运维、安全、学习五个模式');
    expect(allContent).toContain('22 个学科');
    expect(allContent).toContain('固定角色助手');
    expect(allContent).toContain('试玩 / 制作 / 素材 / AI');
    expect(allContent).toContain('导演计划轨');
    expect(allContent).toContain('YAN-ZHI 商业授权协议');
    expect(allContent).toContain('tool_list / tool_search / tool_detail');
    expect(allContent).toContain('notes_add');
    expect(allContent).toContain('news_get_feed');
    expect(allContent).toContain('learning_get_course_step');
    expect(allContent).not.toContain('应用自动沉淀三层记忆');
  });

  it('旧设置会按说明版本迁移，system prompt 不再长期注入旧说明', () => {
    expect(SOURCE).toContain('appGuideVersion: number');
    expect(SOURCE).toContain("const guideNeedsMigration = Number(parsed.appGuideVersion) !== APP_GUIDE_VERSION");
    expect(SOURCE).toContain('settings.value.appGuide = DEFAULT_APP_GUIDE');
    expect(SOURCE).toContain('settings.value.appGuideVersion = APP_GUIDE_VERSION');
  });
});
