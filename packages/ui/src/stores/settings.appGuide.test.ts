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
      '首次安装与模型平台',
      '多模式工作台',
      '会话与聊天',
      '模型平台、本地模型与候选池',
      '知识库与内置应用说明',
      '办公模板、Skill 分发、资讯日报、语音成稿与决策考古',
      '资源压力保护与网络恢复',
      '游戏工作室',
      '多媒体工作室',
      '五维记忆',
      '智能体、Skill、工具与 MCP',
      'MCP 工具调用协议',
      '自动路由与智能体选择',
      '笔记中心',
      '资讯中心与行情',
      '天气、日历与个人时间管理',
      '学习模式与图书馆',
      '学习模式工具与沉浸步骤',
      '授权与许可',
      '常见问题与排查',
    ]) {
      expect(APP_GUIDE_DOCS.some((doc) => doc.name === name)).toBe(true);
    }
    // v15（2026-12-28）：同步办公模板中心与四项跨工具机制
    expect(APP_GUIDE_VERSION).toBe(15);
    expect(allContent).toContain('桌面端当前提供 21 个产品模式');
    expect(allContent).toContain('pro 为全部 21 项模式');
    expect(allContent).not.toContain('17 个产品模式');
    expect(allContent).not.toContain('全部 17 项模式');
    expect(allContent).toContain('数控工作室');
    expect(allContent).toContain('电子工坊');
    expect(allContent).toContain('带货视频');
    expect(allContent).toContain('视觉学习：数学图像');
    expect(allContent).toContain('游戏工作室');
    expect(allContent).toContain('接口与协议测试工作台');
    expect(allContent).toContain('AI 导演');
    expect(allContent).toContain('多媒体制作人');
    expect(allContent).toContain('剪辑模式继续独立保留');
    expect(allContent).toContain('定制简历');
    expect(allContent).toContain('移动端提供办公、测试、智造设计、小说、学习、视觉学习、求职七个模式');
    expect(allContent).toContain('22 个学科');
    expect(allContent).toContain('固定角色助手');
    expect(allContent).toContain('试玩 / 制作 / 素材 / AI');
    expect(allContent).toContain('制作运行画布');
    expect(allContent).toContain('YAN-ZHI 商业授权协议');
    expect(allContent).toContain('tool_list / tool_search / tool_detail');
    expect(allContent).toContain('notes_add');
    expect(allContent).toContain('news_get_feed');
    expect(allContent).toContain('learning_get_course_step');
    expect(allContent).toContain('https://vigorduovex.xyz/promo/');
    expect(allContent).toContain('平台内置、默认及他人公开/ACL 授权智能体均为只读');
    expect(allContent).toContain('连续使用达到阈值后会触发休息提醒');
    expect(allContent).toContain('后端端口分别为 3001 / 3002');
    expect(allContent).toContain('560～1120px');
    expect(allContent).toContain('资源压力保护与网络恢复');
    expect(allContent).toContain('等待网络恢复');
    expect(allContent).toContain('信息类MG解说');
    expect(allContent).toContain('AI动画创作');
    expect(allContent).toContain('生图请求记录');
    expect(allContent).toContain('固定项目筛选、全局命令面板、移动空间菜单、归档/回收站计数和自动同步子目录');
    expect(allContent).toContain('CodeGraph 支持同步增量、影响面测算和可交互调用图谱');
    expect(allContent).toContain('本小时/今日额度耗尽时不会把该模型列为可选');
    expect(allContent).toContain('默认模型限频或超时时自动换下一个可用兼容模型');
    expect(allContent).toContain('聊天与生图请求按顺序排队');
    expect(allContent).toContain('office_template_render');
    expect(allContent).toContain('Claude Code、Codex、Cursor 项目规则');
    expect(allContent).toContain('POST /api/news/digest/generate');
    expect(allContent).toContain('说话即成稿与选区改写');
    expect(allContent).toContain('notes_search / meeting_review_get / meeting_items_search');
    expect(allContent).toContain('共享库模式以节点心跳、SQLite WAL 和 busy_timeout 协调并发');
    expect(allContent).not.toContain('同一 data.db 只允许一个后端写入');
    expect(allContent).not.toContain('应用自动沉淀三层记忆');
  });

  it('旧设置会按说明版本迁移，system prompt 不再长期注入旧说明', () => {
    expect(SOURCE).toContain('appGuideVersion: number');
    expect(SOURCE).toContain("const guideNeedsMigration = Number(parsed.appGuideVersion) !== APP_GUIDE_VERSION");
    expect(SOURCE).toContain('settings.value.appGuide = DEFAULT_APP_GUIDE');
    expect(SOURCE).toContain('settings.value.appGuideVersion = APP_GUIDE_VERSION');
  });
});
