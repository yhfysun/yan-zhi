import { db } from '../db.js';
import { getExecutionProfile, type ExecutionProfile } from '../execution-profile.js';

/** 取会话在创建/首次任务时绑定的服务端执行域。 */
export function conversationExecutionProfile(
  conversationId: string | null | undefined,
  fallback: ExecutionProfile = getExecutionProfile(),
): ExecutionProfile {
  if (!conversationId) return fallback;
  try {
    const row = db.prepare('SELECT execution_profile FROM conversation WHERE id = ?').get(conversationId) as
      | { execution_profile?: string | null }
      | undefined;
    return row?.execution_profile === 'hosted_network' || row?.execution_profile === 'local_desktop'
      ? row.execution_profile
      : fallback;
  } catch {
    return fallback;
  }
}
