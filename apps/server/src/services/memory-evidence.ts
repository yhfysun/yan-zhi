export interface MemoryEvidenceMessage {
  id: string;
  role: string;
  content: string;
}

export interface MemoryEvidenceClaim {
  messageId?: unknown;
  quote?: unknown;
  claimedUserStatement?: boolean;
}

export interface MemoryEvidenceValidation {
  valid: boolean;
  messageId: string | null;
  quote: string;
  actualRole: string | null;
  reason: string;
}

function normalizeText(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * 自动抽取证据的唯一校验入口。
 *
 * 模型输出不可信：消息 ID 必须属于本次持久化快照，引用必须能在对应原文中找到；
 * 声称 user_statement 时，证据消息还必须是用户消息。
 */
export function verifyMemoryEvidence(
  claim: MemoryEvidenceClaim,
  messages: MemoryEvidenceMessage[],
  snapshotMessageIds: string[],
): MemoryEvidenceValidation {
  const snapshot = new Set(snapshotMessageIds);
  const messageId = String(claim.messageId || '').trim();
  const quote = String(claim.quote || '').replace(/\s+/g, ' ').trim();
  if (!messageId && !quote) {
    return {
      valid: false,
      messageId: null,
      quote: '',
      actualRole: null,
      reason: '缺少 evidenceMessageId 或 evidenceQuote，无法验证原文',
    };
  }

  let hit: MemoryEvidenceMessage | undefined;
  if (messageId) {
    hit = messages.find((m) => m.id === messageId);
    if (!hit) {
      return {
        valid: false,
        messageId,
        quote,
        actualRole: null,
        reason: '引用的消息不存在或不属于本次来源会话',
      };
    }
    if (!snapshot.has(messageId)) {
      return {
        valid: false,
        messageId,
        quote,
        actualRole: hit.role,
        reason: '引用的消息已不在本次抽取快照中',
      };
    }
  } else {
    const normalizedQuote = normalizeText(quote);
    const candidates = messages.filter((m) => snapshot.has(m.id) && normalizeText(m.content).includes(normalizedQuote));
    if (claim.claimedUserStatement) {
      hit = candidates.find((m) => m.role === 'user');
    } else {
      hit = candidates[0];
    }
    if (!hit) {
      return {
        valid: false,
        messageId: null,
        quote,
        actualRole: candidates[0]?.role || null,
        reason: claim.claimedUserStatement
          ? '原文引用未出现在本次快照的用户消息中'
          : '原文引用未出现在本次抽取快照中',
      };
    }
  }

  if (quote && !normalizeText(hit.content).includes(normalizeText(quote))) {
    return {
      valid: false,
      messageId: hit.id,
      quote,
      actualRole: hit.role,
      reason: '引用文本与所指向的消息原文不一致',
    };
  }

  if (claim.claimedUserStatement && hit.role !== 'user') {
    return {
      valid: false,
      messageId: hit.id,
      quote,
      actualRole: hit.role,
      reason: `证据来自${hit.role === 'assistant' ? '助手推断' : hit.role}，不能标为用户直接陈述`,
    };
  }

  return {
    valid: true,
    messageId: hit.id,
    quote: quote || hit.content.slice(0, 200),
    actualRole: hit.role,
    reason: hit.role === 'user' ? '已核对用户原文引用' : '已核对对话证据，按助手推断处理',
  };
}
