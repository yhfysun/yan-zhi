import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

/**
 * ChatGPT/Codex 订阅专属工具。
 *
 * 这些端点使用订阅 OAuth 凭据，和数据库中的 OpenAI 兼容平台 Key 不是同一条
 * 通道，因此必须与 api_image_generate / research_* 分开命名。视频生成来自
 * Grok 订阅而不是 Codex，在 Grok provider 接入前不暴露一个必然失败的工具。
 */
export function registerSubscriptionTools(m: Map<ApiModuleName, ToolDefinition[]>) {
  m.set('subscription', [
    {
      name: 'api_codex_web_search',
      description:
        'ChatGPT/Codex 订阅托管联网搜索。使用用户已登录的 Codex 订阅，按剩余额度选择账号并在 429/5xx 时自动切换。' +
        '返回可直接阅读的 content 与 sources[{title,url,snippet}]；sources 只包含 HTTP/HTTPS 链接。' +
        '适合需要实时网页信息、且希望复用 Codex 订阅额度时使用；普通站内检索或需要登录态网页操作仍用 research_* / 浏览器工具。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索问题或关键词，最多 4000 字' },
          maxResults: {
            type: 'integer',
            minimum: 1,
            maximum: 20,
            description: '可选，最多返回多少条来源，默认 8',
          },
        },
        required: ['query'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          content: { type: 'string' },
          sources: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                url: { type: 'string' },
                snippet: { type: 'string' },
              },
              required: ['url'],
            },
          },
          truncated: { type: 'boolean' },
        },
        required: ['content', 'sources', 'truncated'],
      },
    },
    {
      name: 'api_codex_image_generate',
      description:
        'ChatGPT/Codex 订阅生图（gpt-image-2）。使用用户已登录的 Codex 订阅账号池，按额度选择账号并在 429/5xx 时自动切换。' +
        '生成结果会保存到当前会话交付目录并返回 {type:"image",url,file,model}，界面可直接预览。' +
        '该工具只做文生图；需要参考图编辑、多图合成或指定第三方生图模型时用 api_image_generate。',
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '画面描述，最多 8000 字（主体、场景、构图、光线、风格）' },
          size: {
            type: 'string',
            enum: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
            description: '可选，图片尺寸；不传使用上游默认值',
          },
          quality: {
            type: 'string',
            enum: ['low', 'medium', 'high', 'auto'],
            description: '可选，生成质量；不传使用上游默认值',
          },
        },
        required: ['prompt'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['image'] },
          url: { type: 'string' },
          file: { type: 'string' },
          model: { type: 'string' },
          revisedPrompt: { type: 'string' },
          images: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                file: { type: 'string' },
                mediaType: { type: 'string' },
              },
              required: ['url', 'file', 'mediaType'],
            },
          },
        },
        required: ['type', 'url', 'file', 'model'],
      },
    },
  ]);
}
