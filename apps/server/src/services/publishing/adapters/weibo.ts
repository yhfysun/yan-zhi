import type {
  ChannelCapabilities,
  PreflightResult,
  PublishAdapter,
  PublishAdapterContext,
  PublishQueryInput,
  PublishQueryResult,
  PublishSubmitResult,
  RawPublishMetric,
} from '../types.js';
import { PublishAdapterError, asRecord, credentialValue } from './common.js';
import {
  PublishHttpError,
  defaultPublishHttp,
  type PublishHttp,
  type PublishHttpResponse,
} from './http.js';

export interface WeiboPublishAdapterOptions {
  http?: PublishHttp;
  apiBase?: string;
}

function formBody(params: Record<string, unknown>): string {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') form.set(key, String(value));
  }
  return form.toString();
}

function appendQuery(url: string, params: Record<string, unknown>): string {
  const next = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') next.searchParams.set(key, String(value));
  }
  return next.toString();
}

function weiboText(context: PublishAdapterContext): string {
  const explicit = String(context.target.variant.text || '').trim();
  if (explicit) return explicit;
  return [
    String(context.target.variant.title || context.content.title || '').trim(),
    String(context.target.variant.body || context.content.content || '').trim(),
    String(context.target.variant.tags || context.content.tags || '').trim(),
  ].filter(Boolean).join('\n');
}

function ensureWeiboOk(response: PublishHttpResponse, action: string, outcomeUnknown = false): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new PublishAdapterError(
      `微博${action}失败（HTTP ${response.status}）：${response.text.slice(0, 300) || '空响应'}`,
      {
        code: 'WEIBO_HTTP_ERROR',
        outcomeUnknown,
        platformCode: response.json?.error_code as string | number | undefined,
        raw: response.json || {},
      },
    );
  }
  if (!response.json) throw new PublishAdapterError(`微博${action}返回非 JSON 响应`, { code: 'WEIBO_BAD_RESPONSE' });
  if (response.json.error_code || response.json.error) {
    throw new PublishAdapterError(
      `微博${action}失败：${String(response.json.error || response.json.error_code || '未知错误')}`,
      {
        code: 'WEIBO_API_ERROR',
        outcomeUnknown,
        platformCode: response.json.error_code as string | number | undefined,
        raw: response.json,
      },
    );
  }
  return response.json;
}

export class WeiboPublishAdapter implements PublishAdapter {
  readonly platform = 'weibo';
  readonly capabilities: ChannelCapabilities = {
    platform: 'weibo',
    label: '微博',
    formats: ['image_text', 'article'],
    channels: ['official_api', 'browser_recipe'],
    supportsAutoPublish: true,
    supportsQuery: true,
    supportsMetrics: true,
    credentialFields: [
      { key: 'accessToken', label: 'Access Token', secret: true },
    ],
    notes: [
      '官方适配器当前支持文本/长文发布；配图、话题能力仍可使用网页通道。',
      '旧版接口受应用审核、权限和频次策略约束。',
    ],
  };

  private readonly http: PublishHttp;
  private readonly apiBase: string;

  constructor(options: WeiboPublishAdapterOptions = {}) {
    this.http = options.http || defaultPublishHttp;
    this.apiBase = options.apiBase || 'https://api.weibo.com';
  }

  async validate(context: PublishAdapterContext): Promise<PreflightResult> {
    const errors: PreflightResult['errors'] = [];
    const warnings: PreflightResult['warnings'] = [];
    if (!String(context.account.credentials.accessToken || '').trim()) {
      errors.push({ code: 'ACCOUNT_TOKEN_REQUIRED', message: '账号缺少 Access Token', field: 'accessToken' });
    }
    const text = weiboText(context);
    if (!text) errors.push({ code: 'TEXT_REQUIRED', message: '微博内容不能为空', field: 'content' });
    if (text.length > 5000) {
      errors.push({ code: 'TEXT_TOO_LONG', message: '微博长文内容不能超过 5000 字', field: 'content' });
    } else if (text.length > 140) {
      warnings.push({ code: 'LONG_TEXT_ENABLED', message: '内容超过 140 字，将使用微博长文参数发布' });
    }
    if (context.content.mediaPaths.length) {
      warnings.push({ code: 'WEIBO_MEDIA_NOT_UPLOADED', message: '官方文本适配器不会上传图片，配图请使用网页通道' });
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  async publish(context: PublishAdapterContext): Promise<PublishSubmitResult> {
    const accessToken = credentialValue(context.account.credentials, 'accessToken', 'Access Token');
    const status = weiboText(context);
    const payload = formBody({
      access_token: accessToken,
      status,
      is_longtext: status.length > 140 ? 1 : 0,
      visible: Number(context.target.variant.visible) === 1 ? 1 : 0,
    });
    let response: PublishHttpResponse;
    try {
      response = await this.http({
        url: `${this.apiBase.replace(/\/+$/, '')}/2/statuses/update.json`,
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: payload,
        timeoutMs: 60_000,
      });
    } catch (error) {
      if (error instanceof PublishHttpError) {
        throw new PublishAdapterError(error.message, {
          code: 'WEIBO_PUBLISH_NETWORK',
          outcomeUnknown: true,
        });
      }
      throw error;
    }
    const json = ensureWeiboOk(response, '发布微博', true);
    const id = String(json.idstr || json.mid || json.id || '').trim();
    if (!id) {
      throw new PublishAdapterError('微博发布成功但缺少作品 ID，需查询作品对账', {
        code: 'WEIBO_MISSING_ID',
        outcomeUnknown: true,
        raw: json,
      });
    }
    return {
      platformContentId: id,
      platformUrl: `https://weibo.com/detail/${id}`,
      status: Number(context.target.variant.visible) === 1 ? 'under_review' : 'published',
      raw: json,
    };
  }

  async query(input: PublishQueryInput): Promise<PublishQueryResult> {
    const accessToken = credentialValue(input.account.credentials, 'accessToken', 'Access Token');
    const id = String(input.target.platformContentId || '').trim();
    if (!id) throw new PublishAdapterError('发布目标缺少微博 ID', { code: 'MISSING_PLATFORM_ID' });
    const response = await this.http({
      url: appendQuery(`${this.apiBase}/2/statuses/show.json`, { access_token: accessToken, id }),
      method: 'GET',
    });
    const json = ensureWeiboOk(response, '查询微博');
    return {
      status: 'published',
      platformUrl: `https://weibo.com/detail/${String(json.idstr || id)}`,
      raw: json,
    };
  }

  async collectMetrics(input: PublishQueryInput): Promise<RawPublishMetric | null> {
    const accessToken = credentialValue(input.account.credentials, 'accessToken', 'Access Token');
    const id = String(input.target.platformContentId || '').trim();
    if (!id) return null;
    const response = await this.http({
      url: appendQuery(`${this.apiBase}/2/statuses/show.json`, { access_token: accessToken, id }),
      method: 'GET',
    });
    const json = asRecord(ensureWeiboOk(response, '查询微博数据'));
    return {
      comments: Number(json.comments_count) || 0,
      likes: Number(json.attitudes_count) || 0,
      shares: Number(json.reposts_count) || 0,
      raw: json,
    };
  }
}
