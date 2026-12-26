import { describe, expect, it } from 'vitest';
import { summarizeWorkcellEvidence, type EvidenceRow } from '../src/services/task-evidence.js';

describe('Workcell evidence metrics', () => {
  it('汇总改动规模、shortcut 债务、验证与独立审查阻断项', () => {
    const evidence = [
      {
        id: 'e1', task_id: 't1', workcell_id: 'w1', kind: 'test', label: '测试通过',
        status: 'passed', ref: null, payload_json: '{}', digest: null, created_at: 1,
      },
      {
        id: 'e2', task_id: 't1', workcell_id: 'w1', kind: 'command', label: '验证已过期',
        status: 'unknown', ref: null, payload_json: '{"stale":true}', digest: null, created_at: 2,
      },
    ] as EvidenceRow[];
    const metrics = summarizeWorkcellEvidence(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1 +1,2 @@',
        '-old',
        '+new',
        '+// shortcut: 仅内存锁, 多节点时改数据库租约',
        'diff --git a/src/new.ts b/src/new.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/new.ts',
        '+export const x = 1;',
      ].join('\n'),
      ['src/a.ts', 'src/new.ts'],
      evidence,
      [{
        status: 'changes_requested',
        findings_json: JSON.stringify({ blockingFindings: [{ file: 'src/a.ts' }, { file: 'src/new.ts' }] }),
      }],
    );
    expect(metrics).toMatchObject({
      changedFiles: 2,
      addedLines: 3,
      removedLines: 1,
      newFiles: 1,
      existingFilesChanged: 1,
      shortcutDebts: 1,
      evidenceCount: 2,
      passedEvidence: 1,
      staleEvidence: 1,
      reviewCount: 1,
      latestReviewStatus: 'changes_requested',
      latestReviewBlockers: 2,
    });
  });
});
