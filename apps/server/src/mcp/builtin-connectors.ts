/**
 * 内置 MCP 连接器模板：让用户一键创建连接，而不是手工填地址与鉴权参数。
 *
 * 模板只描述**连接层**（地址、传输、授权方式）；工具名与模型能力一律运行时发现，
 * 不在这里硬编码任何模型名、时长或价格。
 */
import { LIBTV_CONNECTOR_TEMPLATE } from '@yan-zhi/shared';

export interface BuiltinMcpConnectorTemplate {
  id: string;
  name: string;
  description: string;
  transport: 'http' | 'sse' | 'stdio';
  url?: string;
  auth: {
    mode: 'oauth2.1' | 'none';
    dynamicClientRegistration: boolean;
    authorizationServerMetadata?: string;
    protectedResourceMetadata?: string;
    resource?: string;
  };
  /** 提示用户：提示词与素材会上传至第三方服务。 */
  dataSharingNotice?: string;
}

export const BUILTIN_MCP_CONNECTOR_TEMPLATES: BuiltinMcpConnectorTemplate[] = [
  {
    id: LIBTV_CONNECTOR_TEMPLATE.id,
    name: LIBTV_CONNECTOR_TEMPLATE.name,
    description: LIBTV_CONNECTOR_TEMPLATE.description,
    transport: LIBTV_CONNECTOR_TEMPLATE.transport,
    url: LIBTV_CONNECTOR_TEMPLATE.url,
    auth: {
      mode: LIBTV_CONNECTOR_TEMPLATE.auth.mode,
      dynamicClientRegistration: LIBTV_CONNECTOR_TEMPLATE.auth.dynamicClientRegistration,
      authorizationServerMetadata: LIBTV_CONNECTOR_TEMPLATE.auth.authorizationServerMetadata,
      protectedResourceMetadata: LIBTV_CONNECTOR_TEMPLATE.auth.protectedResourceMetadata,
      resource: LIBTV_CONNECTOR_TEMPLATE.auth.resource,
    },
    dataSharingNotice: '连接后，提示词、图片和音视频素材会上传至第三方服务（LibTV）用于生成。',
  },
];

export function findBuiltinMcpConnectorTemplate(id: string): BuiltinMcpConnectorTemplate | undefined {
  return BUILTIN_MCP_CONNECTOR_TEMPLATES.find((template) => template.id === id);
}
