import { splitUserContent } from '../../utils/user-attachments';
import {
  extractResumeTextFromBytes,
  isResumeAttachmentCandidate,
  parseResumeText,
  type ParsedResume,
} from './career-resume-parser';

export interface CareerChatResumeImport {
  fileName: string;
  path: string;
  parsed: ParsedResume;
}

export interface CareerChatResumeFailure {
  fileName: string;
  path?: string;
  error: string;
}

export interface CareerChatResumeImportResult {
  text: string;
  imports: CareerChatResumeImport[];
  failures: CareerChatResumeFailure[];
}

/**
 * 从聊天消息的附件注入块中导入简历。
 *
 * 聊天消息里的文件正文不会进入画像抽取器：发送时只会追加文件名和落盘路径。
 * 这里复用同一套简历解析器读取附件字节，让“聊天里发简历”与“简历资产导入”
 * 得到一致的结构化结果。
 */
export async function importCareerChatResumes(
  rawContent: string,
  readBytes: (path: string) => Promise<Uint8Array>,
): Promise<CareerChatResumeImportResult> {
  const { text, attachments } = splitUserContent(rawContent);
  const candidates = attachments
    .filter((attachment) => (
      attachment.kind === 'file'
      && Boolean(attachment.path)
      && isResumeAttachmentCandidate(attachment.name, text)
    ))
    .slice(0, 3);
  const imports: CareerChatResumeImport[] = [];
  const failures: CareerChatResumeFailure[] = [];

  for (const attachment of candidates) {
    const path = String(attachment.path || '');
    try {
      const bytes = await readBytes(path);
      const rawText = await extractResumeTextFromBytes(bytes, attachment.name);
      const parsed = parseResumeText(rawText, `聊天简历 · ${attachment.name}`);
      const looksLikeResume = /简历|履历|resume|curriculum\s+vitae|\bcv\b/i.test(`${attachment.name} ${text}`)
        || /(?:工作经历|实习经历|职业经历|教育经历|求职意向|个人简历|work\s+experience|education)/i.test(rawText)
        || Boolean(parsed.profile.experiences?.length);
      if (!looksLikeResume) continue;
      imports.push({
        fileName: attachment.name,
        path,
        parsed,
      });
    } catch (error) {
      failures.push({
        fileName: attachment.name,
        path,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { text, imports, failures };
}
