import { api } from '../../api/client';

export interface DesignTokenSet {
  colors: string[];
  typography: string[];
  spacing: string[];
  radii: string[];
  shadows: string[];
  motion: string[];
}

export interface UiDesignInspiration {
  id: string;
  projectId: string;
  name: string;
  filePath?: string;
  sourceUrl?: string;
  license?: string;
  tags: string[];
  palette: string[];
  typography: string[];
  layoutNotes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignComponent {
  id: string;
  projectId: string;
  name: string;
  sourcePath?: string;
  variants: string[];
  states: string[];
  screenshotPath?: string;
  codeFingerprint?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignProposal {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  previewUrl?: string;
  previewPath?: string;
  inspirationIds: string[];
  componentIds: string[];
  tokenSet: DesignTokenSet;
  status: 'draft' | 'selected' | 'archived';
  createdAt: number;
  updatedAt: number;
}

export type UiDesignViewport = 'desktop' | 'tablet' | 'mobile' | 'custom';

export interface UiDesignViewportCheck {
  id: string;
  projectId: string;
  proposalId?: string;
  viewport: UiDesignViewport;
  width: number;
  height: number;
  screenshotPath?: string;
  status: 'passed' | 'warning' | 'failed';
  issues: string[];
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UiDesignAuditFinding {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  path?: string;
  line?: number;
}

export interface UiDesignAuditResult {
  projectId: string;
  proposalId?: string;
  status: 'passed' | 'warning' | 'failed';
  componentCount: number;
  reachableComponents: number;
  viewportChecks: number;
  passedViewports: string[];
  staleScreenshots: number;
  findings: UiDesignAuditFinding[];
  generatedAt: number;
}

export interface UiDesignAuditRun {
  id: string;
  projectId: string;
  status: UiDesignAuditResult['status'];
  result: UiDesignAuditResult;
  createdAt: number;
}

export interface UiDesignProject {
  id: string;
  userId: string;
  name: string;
  status: 'draft' | 'in_review' | 'approved' | 'archived';
  workspaceDir: string;
  productBrief: string;
  audience: string;
  constraints: string[];
  tokenSet: DesignTokenSet;
  inspirations: UiDesignInspiration[];
  components: UiDesignComponent[];
  proposals: UiDesignProposal[];
  viewportChecks: UiDesignViewportCheck[];
  latestAudit?: UiDesignAuditRun;
  createdAt: number;
  updatedAt: number;
}

function errOf(result: unknown): string {
  return String((result as { error?: unknown })?.error || '请求失败');
}

export async function listUiDesignProjects(): Promise<UiDesignProject[]> {
  const result = await api.get<UiDesignProject[]>('/plugin/ui-design-workbench/projects');
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function saveUiDesignProject(
  payload: Record<string, unknown>,
  projectId?: string,
): Promise<UiDesignProject> {
  const result = projectId
    ? await api.put<UiDesignProject>(`/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}`, payload)
    : await api.post<UiDesignProject>('/plugin/ui-design-workbench/projects', payload);
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteUiDesignProject(projectId: string): Promise<void> {
  const result = await api.delete<{ removed: boolean }>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}`,
  );
  if (!('data' in result)) throw new Error(errOf(result));
}

export async function addUiDesignInspiration(
  projectId: string,
  payload: Record<string, unknown>,
): Promise<UiDesignProject> {
  const result = await api.post<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/inspirations`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteUiDesignInspiration(projectId: string, itemId: string): Promise<UiDesignProject> {
  const result = await api.delete<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/inspirations/${encodeURIComponent(itemId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addUiDesignComponent(
  projectId: string,
  payload: Record<string, unknown>,
): Promise<UiDesignProject> {
  const result = await api.post<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/components`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteUiDesignComponent(projectId: string, componentId: string): Promise<UiDesignProject> {
  const result = await api.delete<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/components/${encodeURIComponent(componentId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addUiDesignProposal(
  projectId: string,
  payload: Record<string, unknown>,
): Promise<UiDesignProject> {
  const result = await api.post<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/proposals`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function selectUiDesignProposal(projectId: string, proposalId: string): Promise<UiDesignProject> {
  const result = await api.post<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/proposals/${encodeURIComponent(proposalId)}/select`,
    {},
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteUiDesignProposal(projectId: string, proposalId: string): Promise<UiDesignProject> {
  const result = await api.delete<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/proposals/${encodeURIComponent(proposalId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addUiDesignViewportCheck(
  projectId: string,
  payload: Record<string, unknown>,
): Promise<UiDesignProject> {
  const result = await api.post<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/viewport-checks`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteUiDesignViewportCheck(
  projectId: string,
  checkId: string,
): Promise<UiDesignProject> {
  const result = await api.delete<UiDesignProject>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/viewport-checks/${encodeURIComponent(checkId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function auditUiDesignProject(projectId: string): Promise<UiDesignAuditRun> {
  const result = await api.post<UiDesignAuditRun>(
    `/plugin/ui-design-workbench/projects/${encodeURIComponent(projectId)}/audit`,
    {},
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}
