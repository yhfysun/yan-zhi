import os from 'node:os';
import path from 'node:path';
import type { BuiltinOfficeTemplate, OfficeTemplateValues } from '@yan-zhi/shared';
import { getPlatformAdapter } from '../platform/types';
import { getPythonScript, runPythonScript } from '../tool/builtin/python-runtime';
import { joinPath } from '../tool/builtin/fs-walk';

function lastJsonLine(stdout: string): any {
  const line = String(stdout || '').trim().split('\n').filter(Boolean).pop() || '{}';
  return JSON.parse(line);
}

export interface OfficeTemplateRenderResult {
  path: string;
  kind: 'doc' | 'sheet' | 'slides';
  verification: {
    kind?: string;
    paragraphs?: number;
    tables?: number;
    slides?: number;
    sheets?: string[];
    maxRow?: number;
    maxColumn?: number;
    size?: number;
  };
}

export async function renderBuiltinOfficeTemplateFile(
  template: BuiltinOfficeTemplate,
  values: OfficeTemplateValues,
  outputPath: string,
  workspaceDir?: string,
): Promise<OfficeTemplateRenderResult> {
  const fs = getPlatformAdapter().fs;
  const script = getPythonScript('office/office_templates.py');
  if (!script) throw new Error('办公模板渲染脚本缺失（office/office_templates.py）');

  const tempRoot = workspaceDir && workspaceDir.trim()
    ? joinPath(workspaceDir.trim(), '.yan-zhi/tmp')
    : os.tmpdir();
  const jsonPath = joinPath(
    tempRoot,
    `yz_office_template_${Date.now()}_${Math.random().toString(36).slice(2)}.json`,
  );
  const payload = {
    kind: template.kind,
    renderSpec: template.renderSpec,
    values,
  };
  try {
    if (workspaceDir && workspaceDir.trim()) await fs.mkdir(tempRoot);
    await fs.writeFileBase64(
      jsonPath,
      Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
    );
    const r = await runPythonScript(
      script,
      ['render', '--json-file', jsonPath, '--path', outputPath],
      { timeout: 90000, cwd: workspaceDir || path.dirname(outputPath) },
    );
    if (r.exitCode !== 0) {
      throw new Error((r.stderr || r.stdout || '模板渲染失败').slice(0, 500));
    }
    const parsed = lastJsonLine(r.stdout);
    if (parsed?.ok === false) throw new Error(String(parsed.error || '模板渲染失败'));
    const result = parsed?.result || {};
    return {
      path: outputPath,
      kind: template.kind,
      verification: result,
    };
  } finally {
    try { await fs.remove(jsonPath); } catch { /* ignore */ }
  }
}

export async function copyWorkspaceOfficeTemplateFile(
  sourcePath: string,
  outputPath: string,
): Promise<void> {
  const fs = getPlatformAdapter().fs;
  if (fs.copy) {
    await fs.copy(sourcePath, outputPath);
    return;
  }
  const b64 = await fs.readFileBase64(sourcePath);
  await fs.writeFileBase64(outputPath, b64);
}
