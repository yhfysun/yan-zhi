// 知识图谱与自适应诊断纯函数（2027-01-02；依据 cn-math-taxonomy 口径）
// ★ 合规：只服务学习「总览层」的导航与诊断入口，知识点学习仍走沉浸式单步学习台
// （见 docs/学习模式设计准则.md）。题库须逐科真实提供，不得生成假题。
export interface KnowledgeTopic {
  id: string;
  name: string;
  stage: string;
  prerequisites: Array<{ id: string; hard: boolean }>;
}

export interface DiagnosisQuestion {
  id: string;
  topicId: string;
  level: '基础' | '标准' | '提高';
}

export type AnswerResult = boolean;
export type TopicStatus = 'mastered' | 'shaky' | 'weak' | 'untested';

export interface DiagnosisResult {
  statuses: Record<string, TopicStatus>;
  rootCauses: string[];
  learningPath: string[];
  stats: { answered: number; weak: number; shaky: number; mastered: number; untested: number };
}

/** 局部先修图：默认向上 2 层、向下 1 层，按学段分色由前端处理 */
export function buildLocalPrereqGraph(
  targetId: string,
  topics: KnowledgeTopic[],
  up = 2,
  down = 1,
): { ancestors: string[]; descendants: string[] } {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const ancestors: string[] = [];
  const descendants: string[] = [];
  const seenUp = new Set<string>([targetId]);
  const seenDown = new Set<string>([targetId]);
  let frontier = [targetId];
  for (let depth = 0; depth < up; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const p of byId.get(id)?.prerequisites || []) {
        if (seenUp.has(p.id)) continue;
        seenUp.add(p.id);
        ancestors.push(p.id);
        next.push(p.id);
      }
    }
    frontier = next;
  }
  frontier = [targetId];
  for (let depth = 0; depth < down; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const t of topics) {
        if (t.prerequisites.some((p) => p.id === id) && !seenDown.has(t.id)) {
          seenDown.add(t.id);
          descendants.push(t.id);
          next.push(t.id);
        }
      }
    }
    frontier = next;
  }
  return { ancestors, descendants };
}

/**
 * 自适应诊断：每个知识点最多问 2 题。
 * - 第 1 题答对 → 掌握，剪枝该点全部先修
 * - 第 2 题也错 → 薄弱，沿先修回溯（hard 优先于 soft）
 * - 一错一对 → 不稳，进学习路径但不回溯
 */
export function runAdaptiveDiagnosis(
  targetId: string,
  topics: KnowledgeTopic[],
  questions: DiagnosisQuestion[],
  answer: (q: DiagnosisQuestion) => AnswerResult,
  maxQuestions = 16,
): DiagnosisResult {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const byTopic = new Map<string, DiagnosisQuestion[]>();
  for (const q of questions) {
    if (!byTopic.has(q.topicId)) byTopic.set(q.topicId, []);
    byTopic.get(q.topicId)!.push(q);
  }
  const statuses: Record<string, TopicStatus> = {};
  const queue: string[] = [targetId];
  const visited = new Set<string>();
  let answered = 0;

  while (queue.length && answered < maxQuestions) {
    const id = queue.shift()!;
    if (visited.has(id) || !byId.has(id)) continue;
    visited.add(id);
    const qs = (byTopic.get(id) || []).slice(0, 2);
    if (!qs.length) { statuses[id] = 'untested'; continue; }

    const first = answer(qs[0]);
    answered++;
    if (first) {
      statuses[id] = 'mastered';
      continue; // 答对即剪枝整条先修链
    }
    if (qs.length < 2 || answered >= maxQuestions) {
      statuses[id] = 'weak';
      queue.push(...prereqIds(byId.get(id)!, true));
      continue;
    }
    const second = answer(qs[1]);
    answered++;
    if (second) {
      statuses[id] = 'shaky';
    } else {
      statuses[id] = 'weak';
      queue.push(...prereqIds(byId.get(id)!, true));
    }
  }
  for (const id of queue) if (!statuses[id]) statuses[id] = 'untested';

  const rootCauses = Object.entries(statuses)
    .filter(([id, s]) => s === 'weak' && prereqIds(byId.get(id)!, false).every((p) => statuses[p] !== 'weak'))
    .map(([id]) => id);

  const learningPath = Object.entries(statuses)
    .filter(([, s]) => s === 'weak' || s === 'shaky')
    .map(([id]) => ({ id, rank: stageRank(byId.get(id)?.stage || '') }))
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.id);

  return {
    statuses,
    rootCauses,
    learningPath,
    stats: {
      answered,
      weak: Object.values(statuses).filter((s) => s === 'weak').length,
      shaky: Object.values(statuses).filter((s) => s === 'shaky').length,
      mastered: Object.values(statuses).filter((s) => s === 'mastered').length,
      untested: Object.values(statuses).filter((s) => s === 'untested').length,
    },
  };
}

/** 学段顺序（不是拼音序）：小学 → 初中 → 高中 */
function stageRank(stage: string): number {
  const m = /([一二三四五六七八九])年级/.exec(stage);
  if (stage.includes('小学')) return m ? Number('一二三四五六七八九'.indexOf(m[1]) + 1) : 1;
  if (m) return 10 + Number('一二三四五六七八九'.indexOf(m[1]) + 1);
  if (stage.includes('高一')) return 21;
  if (stage.includes('高二')) return 22;
  if (stage.includes('高三')) return 23;
  return 99;
}

function prereqIds(topic: KnowledgeTopic, hardFirst: boolean): string[] {
  const list = [...topic.prerequisites];
  if (hardFirst) list.sort((a, b) => Number(b.hard) - Number(a.hard));
  return list.map((p) => p.id);
}
