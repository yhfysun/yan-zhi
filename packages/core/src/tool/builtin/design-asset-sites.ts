// design_asset_sites 内置工具 —— 免费设计素材站点清单（图标/插画/照片/音效）
// 纯静态信息工具（registry 直执行，无网络调用）：返回站点、许可、下载方式与推荐工作流。
// 清单为单一数据源，来自 @yan-zhi/shared，与 UI「素材」面板共用。
// 下载动作由模型委派 pageAgent（浏览器登录态）或 http_request（Openverse 免鉴权 API）执行。
import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { filterDesignAssetSites } from '@yan-zhi/shared';

export class DesignAssetSitesTool implements BuiltInTool {
  name = 'design_asset_sites';
  description =
    '查询内置的免费设计素材站点清单（图标/插画/照片，含许可与下载方式）：阿里 iconfont、字节 IconPark、unDraw、Openverse（免鉴权 API）等。' +
    '用于给动画/封面/文章找配图：先查本清单选站点，再委派 pageAgent 下载（浏览器站点）或用 http_request 调 Openverse API（免鉴权）。';

  inputSchema = {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['图标', '插画', '照片', '全部'],
        description: '按类型过滤（缺省返回全部）。',
      },
    },
    required: [],
  };

  async execute(args: Record<string, unknown>): Promise<McpCallResult> {
    const kind = String(args?.kind || '全部');
    const list = filterDesignAssetSites(kind);
    const text = [
      '内置免费设计素材站点清单（按需选站，下载动作委派 pageAgent 或 http_request）：',
      '',
      ...list.map((s, i) =>
        `${i + 1}. ${s.name}（${s.kind}）— ${s.url}\n   许可：${s.license}\n   用法：${s.how}\n   适合：${s.bestFor}`),
      '',
      '推荐工作流：图标类用 IconPark/iconfont（SVG 可转 PNG）；真实照片用 Openverse API（本工作台「素材」面板可直接检索，或 http_request 直拉免鉴权）；',
      '插画封面用 unDraw（可调主题色统一品牌感）。下载的素材落到任务产物目录后即可被 anim_compose/demo_compose 引用。',
    ].join('\n');
    return { content: [{ type: 'text', text }] };
  }
}
