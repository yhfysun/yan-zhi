import { describe, expect, it } from 'vitest';
import type { DirEntryInfo, FsAdapter } from '../platform/types';
import {
  decodeWorkspaceOfficeTemplateId,
  encodeWorkspaceOfficeTemplateId,
  listWorkspaceOfficeTemplates,
  saveWorkspaceOfficeTemplate,
  workspaceOfficeTemplateDir,
} from './workspace-office-templates';

function memoryFs(): FsAdapter {
  const files = new Map<string, Buffer>();
  const dirs = new Set<string>();
  const norm = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const parent = (value: string) => norm(value).replace(/\/[^/]+$/, '');
  return {
    async readFile(path) { return files.get(norm(path))?.toString('utf8') || ''; },
    async readFileBase64(path) { return (files.get(norm(path)) || Buffer.alloc(0)).toString('base64'); },
    async writeFile(path, content) {
      dirs.add(parent(path));
      files.set(norm(path), Buffer.from(content, 'utf8'));
    },
    async writeFileBase64(path, b64) {
      dirs.add(parent(path));
      files.set(norm(path), Buffer.from(b64, 'base64'));
    },
    async exists(path) { return files.has(norm(path)) || dirs.has(norm(path)); },
    async stat(path) {
      const key = norm(path);
      if (dirs.has(key)) return { size: 0, mtimeMs: 0, isDir: true };
      if (files.has(key)) return { size: files.get(key)!.length, mtimeMs: 0, isDir: false };
      throw new Error('not found');
    },
    async mkdir(path) { dirs.add(norm(path)); },
    async remove(path) { files.delete(norm(path)); dirs.delete(norm(path)); },
    async copy(from, to) { files.set(norm(to), Buffer.from(files.get(norm(from)) || [])); },
    async readDir(path): Promise<string[]> {
      const prefix = norm(path) + '/';
      return [...new Set([...files.keys(), ...dirs].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length).split('/')[0]))];
    },
    async listDirEntries(path): Promise<DirEntryInfo[]> {
      const names = await this.readDir(path);
      return names.map((name) => ({ name, path: `${norm(path)}/${name}`, isDir: dirs.has(`${norm(path)}/${name}`) }));
    },
  };
}

describe('workspace office templates', () => {
  it('保存后可按语义元数据列出，重名自动加序号且原模板不被覆盖', async () => {
    const fs = memoryFs();
    const ws = 'C:/workspace';
    await fs.mkdir(ws);
    await fs.writeFileBase64(`${ws}/sample.docx`, Buffer.from('docx-a').toString('base64'));

    const first = await saveWorkspaceOfficeTemplate(fs, ws, {
      sourcePath: `${ws}/sample.docx`,
      name: '项目周报',
      description: '适合项目周会的固定周报格式',
      tags: ['项目', '周报'],
    });
    const second = await saveWorkspaceOfficeTemplate(fs, ws, {
      sourcePath: `${ws}/sample.docx`,
      name: '项目周报',
      description: '另一份周报',
    });
    expect(first.filePath).toContain('项目周报.docx');
    expect(second.filePath).toContain('项目周报 (2).docx');
    expect(workspaceOfficeTemplateDir(ws)).toBe('C:/workspace/.office-templates');

    const list = await listWorkspaceOfficeTemplates(fs, ws);
    expect(list).toHaveLength(2);
    const saved = list.find((item) => item.id === first.id);
    expect(saved?.summary).toBe('适合项目周会的固定周报格式');
    expect(saved?.tags).toEqual(expect.arrayContaining(['项目', '周报']));
    expect(decodeWorkspaceOfficeTemplateId(first.id)).toBe('项目周报.docx');
    expect(decodeWorkspaceOfficeTemplateId(encodeWorkspaceOfficeTemplateId('a.docx'))).toBe('a.docx');
  });

  it('拒绝非 Office 扩展名与路径穿越 ID', async () => {
    const fs = memoryFs();
    const ws = 'C:/workspace';
    await fs.mkdir(ws);
    await fs.writeFile(`${ws}/note.txt`, 'x');
    await expect(saveWorkspaceOfficeTemplate(fs, ws, { sourcePath: `${ws}/note.txt` }))
      .rejects.toThrow(/仅支持/);
    expect(decodeWorkspaceOfficeTemplateId('workspace:..%2Fescape.docx')).toBeNull();
    expect(decodeWorkspaceOfficeTemplateId('builtin-id')).toBeNull();
  });
});
