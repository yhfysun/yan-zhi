// OnlyOffice 引擎对接的前端调用（真·高保内嵌可编辑，默认关）。
// 引擎本体由用户自装（不进安装包）；这里只读写应用侧配置、探测健康、取编辑器配置。
import { api, type ApiError } from './client';

export interface OoConfigDto {
  enabled: boolean;
  serverUrl: string;
  reachableHost: string;
  hasJwtSecret: boolean;
}

export interface OoStatusDto {
  enabled: boolean;
  ok: boolean;
  detail: string;
}

/** getDocConfig 返回给 DocsAPI.DocEditor 的原始配置对象（结构由后端签发，前端只透传挂载）。 */
export interface OoDocConfigDto {
  serverUrl: string;
  config: Record<string, any>;
}

export interface OoConfigPatch {
  enabled?: boolean;
  serverUrl?: string;
  reachableHost?: string;
  /** 留空 = 不改动已存的密钥（后端语义） */
  jwtSecret?: string;
}

export const onlyofficeApi = {
  getConfig: () => api.get<OoConfigDto>('/office/onlyoffice/config'),
  saveConfig: (patch: OoConfigPatch) => api.post<OoConfigDto>('/office/onlyoffice/config', patch),
  getStatus: () => api.get<OoStatusDto>('/office/onlyoffice/status'),
  getDocConfig: (path: string) => api.post<OoDocConfigDto>('/office/onlyoffice/doc-config', { path }),
  // 单一开关驱动（后端只做无损检测/复用，绝不擅自安装 Docker 或引擎）
  enable: () => api.post<{ ready: boolean; method?: string; needInstall?: boolean }>('/office/onlyoffice/enable', {}),
  disable: () => api.post<{ ready: boolean }>('/office/onlyoffice/disable', {}),
  getState: () => api.get<{
    ready: boolean;
    enabled: boolean;
    method?: string;
    detecting?: boolean;
    needInstall?: boolean;
    message?: string;
    serverUrl?: string;
  }>('/office/onlyoffice/state'),
};

export type { ApiError };
