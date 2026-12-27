// publish_enqueue 内置工具 —— 内容入发布队列（人工确认后才发布，不代发）
// 注意：实际执行由 server 的 executeTool 拦截处理（写 publish_queue 表），此类仅提供 schema 注册。
import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

export class PublishEnqueueTool implements BuiltInTool {
  name = 'publish_enqueue';
  description =
    '把一个准备好的内容包提交到「发布中心」，可一次选择多个平台目标；每个目标单独确认、发布和回查——' +
    '本工具**只入队，绝不直接发布**。用于演示视频、科普动画、图文等产物的发布流转。';
  inputSchema = {
    type: 'object',
    properties: {
      platform: {
        type: 'string',
        enum: ['douyin', 'kuaishou', 'xiaohongshu', 'bilibili', 'wechat', 'weibo', 'csdn', 'juejin', 'zhihu'],
        description: '单目标平台：douyin=抖音 / kuaishou=快手 / xiaohongshu=小红书 / bilibili=B站 / wechat=公众号 / weibo=微博 / csdn=CSDN / juejin=掘金 / zhihu=知乎专栏。',
      },
      platforms: {
        type: 'array',
        items: {
          type: 'string',
          enum: ['douyin', 'kuaishou', 'xiaohongshu', 'bilibili', 'wechat', 'weibo', 'csdn', 'juejin', 'zhihu'],
        },
        description: '多目标平台列表；提供后优先于 platform。每个平台会生成独立的待确认目标。',
      },
      title: {
        type: 'string',
        description: '发布标题（≤30 字，符合平台规范，不含极限词）。',
      },
      content: {
        type: 'string',
        description: '发布正文/文案（含话题标签建议）。',
      },
      mediaPaths: {
        type: 'array',
        items: { type: 'string' },
        description: '要发布的媒体文件路径列表（如成片 mp4 / 封面图）。',
      },
      tags: {
        type: 'string',
        description: '话题标签（空格分隔，如 "#AI #大模型"）。',
      },
      collection: {
        type: 'string',
        description: '合集/专栏名（强烈建议传）：同主题内容用统一合集名（如"言智·智能体工程实录"），发布时归入合集能引导连续订阅。系列内容务必保持合集名一致。',
      },
    },
    required: ['title'],
  };

  async execute(_args: Record<string, unknown>): Promise<McpCallResult> {
    return {
      content: [{ type: 'text', text: 'publish_enqueue intercepted by server.' }],
    };
  }
}

/**
 * publish_dispatch —— publish_enqueue 的确定性多目标封装/别名（2026-12-27）。
 * 执行仍走服务端 publish_enqueue 入队逻辑（确定性适配器，不新起 LLM 会话）；
 * 接受 targets[]（字符串或 {platform}）与 mode:'draft'|'update-draft'。
 */
export class PublishDispatchTool implements BuiltInTool {
  name = 'publish_dispatch';
  description =
    '把内容包按 targets[] 多目标提交到发布中心（publish_enqueue 的别名封装）；' +
    '只入队、需人工确认，执行走确定性适配器，不新起 LLM 会话。';
  inputSchema = {
    type: 'object',
    properties: {
      targets: {
        type: 'array',
        description: '目标平台列表：字符串数组或 [{ platform, accountId? }]；与 platforms 二选一。',
        items: {
          oneOf: [
            { type: 'string' },
            {
              type: 'object',
              properties: {
                platform: { type: 'string' },
                accountId: { type: 'string' },
              },
              required: ['platform'],
            },
          ],
        },
      },
      platforms: {
        type: 'array',
        items: { type: 'string' },
        description: '多目标平台列表（兼容 publish_enqueue）。',
      },
      title: { type: 'string', description: '发布标题（≤30 字，不含极限词）。' },
      content: { type: 'string', description: '发布正文/文案。' },
      mediaPaths: { type: 'array', items: { type: 'string' }, description: '媒体文件路径列表。' },
      tags: { type: 'string', description: '话题标签。' },
      collection: { type: 'string', description: '合集/专栏名。' },
      mode: {
        type: 'string',
        enum: ['draft', 'update-draft'],
        description: 'draft=新建待确认目标（默认）；update-draft=内容修订后重推，已有 remote_ref 时更新远端草稿。',
      },
    },
    required: ['title'],
  };

  async execute(_args: Record<string, unknown>): Promise<McpCallResult> {
    return {
      content: [{ type: 'text', text: 'publish_dispatch intercepted by server.' }],
    };
  }
}
