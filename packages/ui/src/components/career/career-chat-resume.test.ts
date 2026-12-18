import { describe, expect, it } from 'vitest';
import { importCareerChatResumes } from './career-chat-resume';
import { isResumeAttachmentCandidate } from './career-resume-parser';

const encoder = new TextEncoder();

describe('career chat resume import', () => {
  it('reads a resume attached to a chat message and extracts experiences', async () => {
    const content = [
      '这是我的简历，请同步个人经历',
      '---',
      '已上传文件：',
      '[文件: 个人简历.txt (1.0 KB, text/plain) 路径: C:\\tmp\\resume.txt]',
    ].join('\n');
    const result = await importCareerChatResumes(content, async (path) => {
      expect(path).toBe('C:\\tmp\\resume.txt');
      return encoder.encode(`
张三
工作经历
2020.03 - 2023.06 | 知行智能 | 高级后端工程师
- 负责模型网关与路由
`);
    });
    expect(result.text).toBe('这是我的简历，请同步个人经历');
    expect(result.failures).toEqual([]);
    expect(result.imports).toHaveLength(1);
    expect(result.imports[0].parsed.profile.experiences?.[0]).toMatchObject({
      company: '知行智能',
      role: '高级后端工程师',
      period: '2020.03 - 2023.06',
    });
  });

  it('skips job-description files that are not resumes', async () => {
    const content = [
      '请帮我看看这个岗位',
      '---',
      '已上传文件：',
      '[文件: 后端岗位JD.txt (1.0 KB, text/plain) 路径: C:\\tmp\\jd.txt]',
    ].join('\n');
    const result = await importCareerChatResumes(content, async () => encoder.encode('岗位职责：负责后端平台建设'));
    expect(result.imports).toEqual([]);
    expect(isResumeAttachmentCandidate('后端岗位JD.txt', '请帮我看看这个岗位')).toBe(false);
  });

  it('reports attachment read failures without throwing', async () => {
    const content = [
      '这是我的简历',
      '---',
      '已上传文件：',
      '[文件: 个人简历.txt (1.0 KB, text/plain) 路径: C:\\tmp\\missing.txt]',
    ].join('\n');
    const result = await importCareerChatResumes(content, async () => {
      throw new Error('文件不存在');
    });
    expect(result.imports).toEqual([]);
    expect(result.failures).toEqual([
      expect.objectContaining({ fileName: '个人简历.txt', error: '文件不存在' }),
    ]);
  });

  it('reports empty or image-only documents instead of importing a blank resume', async () => {
    const content = [
      '这是我的简历',
      '---',
      '已上传文件：',
      '[文件: 个人简历.txt (1.0 KB, text/plain) 路径: C:\\tmp\\empty.txt]',
    ].join('\n');
    const result = await importCareerChatResumes(content, async () => encoder.encode('   \n'));
    expect(result.imports).toEqual([]);
    expect(result.failures[0]?.error).toContain('为空或无法提取');
  });

  it('gives an actionable error for legacy .doc files', async () => {
    const content = [
      '这是我的简历',
      '---',
      '已上传文件：',
      '[文件: 个人简历.doc (1.0 KB, application/msword) 路径: C:\\tmp\\legacy.doc]',
    ].join('\n');
    const result = await importCareerChatResumes(content, async () => encoder.encode('legacy'));
    expect(result.imports).toEqual([]);
    expect(result.failures[0]?.error).toContain('另存为 .docx');
  });
});
