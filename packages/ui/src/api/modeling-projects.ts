import { api } from './client';
import type { ModelingProject } from '../components/cnc-studio/cad/cadProject';

export interface ModelingProjectRevisionResponse {
  current?: {
    projectId: string;
    revision: number;
    name: string;
    document: ModelingProject;
    createdAt: number;
  };
  error?: string;
}

export async function saveModelingProjectRevision(
  project: ModelingProject,
  expectedRevision: number,
): Promise<{ revision: number } | { error: string }> {
  const path = `/modeling/projects/${encodeURIComponent(project.id)}`;
  const result = expectedRevision <= 0
    ? await api.post<ModelingProjectRevisionResponse>(path.replace(/\/[^/]+$/, ''), {
        projectId: project.id,
        document: project,
      })
    : await api.post<ModelingProjectRevisionResponse>(`${path}/revisions`, {
        expectedRevision,
        document: project,
      });
  if ('error' in result) return { error: result.error };
  const current = result.data.current;
  if (!current) return { error: '服务端没有返回 revision' };
  return { revision: current.revision };
}

export async function proposeModelingProjectRevision(
  project: ModelingProject,
  baseRevision: number,
  proposed: ModelingProject,
  note = '',
): Promise<{
  proposalId: string;
  baseRevision: number;
  diff: unknown;
  summary: string[];
} | { error: string }> {
  const result = await api.post<{
    proposalId: string;
    baseRevision: number;
    diff: unknown;
    summary: string[];
  }>(
    `/modeling/projects/${encodeURIComponent(project.id)}/propose`,
    {
      baseRevision,
      document: proposed,
      note,
    },
  );
  if ('error' in result) return { error: result.error };
  return result.data;
}

export async function acceptModelingProjectProposal(
  projectId: string,
  proposalId: string,
): Promise<{ revision: number } | { error: string }> {
  const result = await api.post<{ revision: number }>(
    `/modeling/projects/${encodeURIComponent(projectId)}/accept`,
    { proposalId, confirmed: true },
  );
  if ('error' in result) return { error: result.error };
  return { revision: result.data.revision };
}
