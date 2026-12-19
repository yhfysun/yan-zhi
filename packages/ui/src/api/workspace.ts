import { API_BASE, api } from './client';

export interface WorkspaceBranding {
  id: string;
  slug: string;
  name: string;
  logoUrl: string;
  primaryColor: string;
  loginTitle: string;
  loginSubtitle: string;
  backgroundUrl?: string;
  supportContact: string;
  enabledModules?: string[];
  settings?: Record<string, unknown>;
  status?: string;
}

export interface WorkspaceModule {
  key: string;
  label: string;
  description: string;
  platforms: Array<'desktop' | 'web' | 'mobile'>;
}

export interface WorkspaceMember {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: 'tenant_admin' | 'member';
  status: string;
  joinedAt: number;
  emailVerified: boolean;
}

export interface PlatformWorkspace extends WorkspaceBranding {
  memberCount: number;
  enabledModules: string[];
}

export interface PublicWorkspaceOption {
  slug: string;
  name: string;
}

/** 企业 Logo 可能是远程地址、内置上传地址或 data URL；Electron file:// 下必须转成后端绝对地址。 */
export function resolveWorkspaceAssetUrl(raw?: string, apiBase = API_BASE): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^(?:data:|blob:|https?:\/\/)/i.test(value)) return value;
  if (value.startsWith('/api/')) {
    const origin = String(apiBase || '').replace(/\/api\/?$/, '');
    return `${origin}${value}`;
  }
  return value.startsWith('/') ? `${String(apiBase || '').replace(/\/+$/, '')}${value}` : value;
}

export const workspaceApi = {
  publicList() {
    return api.get<{ workspaces: PublicWorkspaceOption[] }>('/public/workspaces');
  },

  publicBranding(slug: string) {
    return api.get<WorkspaceBranding>(`/public/workspaces/${encodeURIComponent(slug)}`);
  },

  current() {
    return api.get<{
      workspace: WorkspaceBranding;
      role: 'super_admin' | 'tenant_admin' | 'member';
      memberCount: number;
      modules: WorkspaceModule[];
      roleOptions: Array<{ value: string; label: string; desc: string }>;
    }>('/admin/workspace/current');
  },

  updateCurrent(body: Partial<WorkspaceBranding>) {
    return api.patch<{ workspace: WorkspaceBranding }>('/admin/workspace/current', body);
  },

  members() {
    return api.get<{ members: WorkspaceMember[] }>('/admin/workspace/members');
  },

  addMember(body: {
    username: string;
    password?: string;
    displayName?: string;
    email?: string;
    role: 'tenant_admin' | 'member';
  }) {
    return api.post<{ members: WorkspaceMember[] }>('/admin/workspace/members', body);
  },

  setMemberRole(userId: string, role: 'tenant_admin' | 'member') {
    return api.patch<{ members: WorkspaceMember[] }>(`/admin/workspace/members/${encodeURIComponent(userId)}`, { role });
  },

  removeMember(userId: string) {
    return api.delete<{ members: WorkspaceMember[] }>(`/admin/workspace/members/${encodeURIComponent(userId)}`);
  },

  createInvite(body: { role?: 'tenant_admin' | 'member'; expiresInHours?: number; maxUses?: number }) {
    return api.post<{ invite: { code: string; expiresAt: number; maxUses: number; role: string } }>('/admin/workspace/invites', body);
  },

  platformList() {
    return api.get<{ workspaces: PlatformWorkspace[]; modules: WorkspaceModule[] }>('/admin/workspaces');
  },

  platformCreate(body: {
    name: string;
    slug: string;
    primaryColor?: string;
    loginTitle?: string;
    loginSubtitle?: string;
    enabledModules?: string[];
  }) {
    return api.post<{ workspace: PlatformWorkspace }>('/admin/workspaces', body);
  },

  platformUpdate(id: string, body: Partial<PlatformWorkspace>) {
    return api.patch<{ workspace: PlatformWorkspace }>(`/admin/workspaces/${encodeURIComponent(id)}`, body);
  },

  platformDelete(id: string) {
    return api.delete<{ deleted: boolean }>(`/admin/workspaces/${encodeURIComponent(id)}`);
  },
};
