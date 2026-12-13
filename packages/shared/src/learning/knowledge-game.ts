export type KnowledgeGameRuleId = 'K1' | 'K2' | 'K3';
export type KnowledgeGameMethodId = 'insertion' | 'merge' | 'quick-last';
export type KnowledgeGameTag =
  | `${KnowledgeGameRuleId}:follow`
  | `${KnowledgeGameRuleId}:violate`;
export type RhythmKnowledgeRuleId = 'R1' | 'R2' | 'R3';
export type RhythmFillOptionId = 'eighth-rest' | 'quarter-rest' | 'half-rest' | 'none';
export type RhythmKnowledgeTag =
  | `${RhythmKnowledgeRuleId}:follow`
  | `${RhythmKnowledgeRuleId}:violate`;
export type KnowledgeGameId = 'sorting-dispatch' | 'rhythm-meter';
export type KnowledgeGameRef = 'game.sorting-dispatch.v1' | 'game.rhythm-meter.v1';
export type KnowledgeGameKind = 'sorting' | 'rhythm';

export type KnowledgeGamePattern = 'nearly-sorted' | 'reversed' | 'shuffled';

export interface KnowledgeGameAction {
  readonly id: KnowledgeGameMethodId;
  readonly label: string;
  readonly summary: string;
}

export interface KnowledgeGameRound {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly pattern: KnowledgeGamePattern;
  readonly values: readonly number[];
  readonly actions: readonly KnowledgeGameAction[];
  readonly costs: Readonly<Record<KnowledgeGameMethodId, number>>;
  readonly tags: Readonly<Record<KnowledgeGameMethodId, readonly KnowledgeGameTag[]>>;
  readonly primaryRuleId: KnowledgeGameRuleId;
  readonly misconceptionMethodId: KnowledgeGameMethodId;
}

export interface KnowledgeGameTransferOption {
  readonly id: string;
  readonly label: string;
}

export interface KnowledgeGameTransferQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly KnowledgeGameTransferOption[];
  readonly answerId: string;
  readonly explanation: string;
}

export interface KnowledgeGameDefinition {
  readonly id: 'sorting-dispatch';
  readonly gameRef: KnowledgeGameRef;
  readonly kind: 'sorting';
  readonly title: string;
  readonly subjectKey: string;
  readonly courseId: string;
  readonly courseName: string;
  /** 归属科目 key（如 'algorithms'）；与课程登记侧的 subjectKey 对齐。 */
  readonly subjectKey?: string;
  /** 绑定的课程稳定 id（course.<subject>.<topic>）；命中即按稳定 id 绑定，课程改名不断。 */
  readonly courseId?: string;
  /** 全局唯一稳定引用（[a-z0-9][a-z0-9._-]*，≤64）；服务端创建游戏工程时携带、重复绑定 409。 */
  readonly gameRef?: string;
  readonly goal: string;
  readonly steps: readonly string[];
  readonly output: string;
  readonly boundary: string;
  readonly transferQuestion: KnowledgeGameTransferQuestion;
  readonly rules: readonly {
    readonly id: KnowledgeGameRuleId;
    readonly statement: string;
    readonly misconception: string;
  }[];
}

export interface KnowledgeGameSession {
  readonly gameId: 'sorting-dispatch';
  readonly courseName: string;
  readonly seed: number;
  readonly rounds: readonly KnowledgeGameRound[];
  readonly budget: number;
  readonly referenceCost: number;
}

export interface KnowledgeGameChoice {
  readonly roundId: string;
  readonly methodId: KnowledgeGameMethodId;
  readonly cost: number;
  readonly tags: readonly KnowledgeGameTag[];
}

export interface KnowledgeGameRuleVerification {
  readonly ruleId: KnowledgeGameRuleId | RhythmKnowledgeRuleId;
  readonly offered: boolean;
  readonly informedCost: number;
  readonly misconceptionCost: number;
  readonly gapRatio: number;
  readonly ok: boolean;
}

export interface KnowledgeGameVerification {
  readonly ok: boolean;
  readonly offeredTags: readonly (KnowledgeGameTag | RhythmKnowledgeTag)[];
  readonly rules: readonly KnowledgeGameRuleVerification[];
}

export interface KnowledgeGameEvidence {
  readonly version: 1;
  readonly id: string;
  readonly gameId: 'sorting-dispatch';
  readonly courseName: string;
  readonly seed: number;
  readonly passed: boolean;
  readonly totalCost: number;
  readonly budget: number;
  readonly choices: readonly KnowledgeGameChoice[];
  readonly automaticVerification: KnowledgeGameVerification;
  readonly completedAt: number;
}

export interface RhythmKnowledgeAction {
  readonly id: RhythmFillOptionId;
  readonly label: string;
  readonly summary: string;
  readonly beats: number;
}

export interface RhythmMeasureEvent {
  readonly label: string;
  readonly beats: number;
}

export interface RhythmKnowledgeRound {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly meter: string;
  readonly measureBeats: number;
  readonly events: readonly RhythmMeasureEvent[];
  readonly missingBeats: number;
  readonly actions: readonly RhythmKnowledgeAction[];
  readonly costs: Readonly<Record<RhythmFillOptionId, number>>;
  readonly tags: Readonly<Record<RhythmFillOptionId, readonly RhythmKnowledgeTag[]>>;
  readonly primaryRuleId: RhythmKnowledgeRuleId;
  readonly misconceptionOptionId: RhythmFillOptionId;
}

export interface RhythmKnowledgeGameDefinition {
  readonly id: 'rhythm-meter';
  readonly gameRef: KnowledgeGameRef;
  readonly kind: 'rhythm';
  readonly title: string;
  readonly subjectKey: string;
  readonly courseId: string;
  readonly courseName: string;
  /** 归属科目 key（如 'music'）；与课程登记侧的 subjectKey 对齐。 */
  readonly subjectKey?: string;
  /** 绑定的课程稳定 id（course.<subject>.<topic>）；命中即按稳定 id 绑定，课程改名不断。 */
  readonly courseId?: string;
  /** 全局唯一稳定引用（[a-z0-9][a-z0-9._-]*，≤64）；服务端创建游戏工程时携带、重复绑定 409。 */
  readonly gameRef?: string;
  readonly goal: string;
  readonly steps: readonly string[];
  readonly output: string;
  readonly boundary: string;
  readonly transferQuestion: KnowledgeGameTransferQuestion;
  readonly rules: readonly {
    readonly id: RhythmKnowledgeRuleId;
    readonly statement: string;
    readonly misconception: string;
  }[];
}

export interface RhythmKnowledgeGameSession {
  readonly gameId: 'rhythm-meter';
  readonly courseName: string;
  readonly seed: number;
  readonly rounds: readonly RhythmKnowledgeRound[];
  readonly budget: number;
  readonly referenceCost: number;
}

export interface RhythmKnowledgeChoice {
  readonly roundId: string;
  readonly optionId: RhythmFillOptionId;
  readonly cost: number;
  readonly tags: readonly RhythmKnowledgeTag[];
}

export interface RhythmKnowledgeGameEvidence {
  readonly version: 1;
  readonly id: string;
  readonly gameId: 'rhythm-meter';
  readonly courseName: string;
  readonly seed: number;
  readonly passed: boolean;
  readonly totalCost: number;
  readonly budget: number;
  readonly choices: readonly RhythmKnowledgeChoice[];
  readonly automaticVerification: KnowledgeGameVerification;
  readonly completedAt: number;
}

export type AnyKnowledgeGameDefinition =
  | KnowledgeGameDefinition
  | RhythmKnowledgeGameDefinition;
export type AnyKnowledgeGameEvidence =
  | KnowledgeGameEvidence
  | RhythmKnowledgeGameEvidence;

export interface KnowledgeGameAttemptRecord {
  readonly attemptNumber: number;
  readonly evidence: AnyKnowledgeGameEvidence;
  readonly recordedAt: number;
}

export interface KnowledgeGameTransferAttempt {
  readonly questionId: string;
  readonly selectedOptionId: string;
  readonly correct: boolean;
  readonly completedAt: number;
}

export interface KnowledgeGameLearningRecord {
  readonly version: 1;
  readonly gameId: KnowledgeGameId;
  readonly courseName: string;
  readonly attempts: readonly KnowledgeGameAttemptRecord[];
  readonly transferAttempts: readonly KnowledgeGameTransferAttempt[];
}

export interface KnowledgeGameLearningSummary {
  readonly attemptCount: number;
  readonly firstAttemptCost: number | null;
  readonly fifthAttemptCost: number | null;
  readonly costImprovement: number | null;
  readonly fifthAttemptReached: boolean;
  readonly transferPassed: boolean;
  readonly complete: boolean;
}

const ACTIONS: readonly KnowledgeGameAction[] = [
  {
    id: 'insertion',
    label: '插入排序',
    summary: '逐张插入已排好的货架；数据接近有序时比较次数会明显减少。',
  },
  {
    id: 'merge',
    label: '归并排序',
    summary: '拆分后两两合并；需要额外空间，但大乱序输入通常稳定在 n log n。',
  },
  {
    id: 'quick-last',
    label: '末位基准快排',
    summary: '每次拿最后一个元素做基准；对已排序或逆序数据容易退化成平方级。',
  },
] as const;

export const SORTING_KNOWLEDGE_GAME: KnowledgeGameDefinition = {
  id: 'sorting-dispatch',
  gameRef: 'game.sorting-dispatch.v1',
  kind: 'sorting',
  title: '排序调度台',
  subjectKey: 'algorithms',
  courseId: 'course.algorithms.sorting-stability',
  courseName: '算法与数据结构 · 树、堆、排序与索引：归并、快排、堆排和稳定性',
  subjectKey: 'algorithms',
  courseId: 'course.algorithms.sorting',
  gameRef: 'kg.algorithms.sorting-dispatch',
  goal: '根据数据有序程度与规模选择排序方法，用真实比较次数证明选择依据。',
  steps: ['读这批货的顺序', '选择排序方法', '核对比较次数与规则证据'],
  output: '三轮排序决策、总比较次数与 K1–K3 规则证据',
  boundary: '只验证排序规则是否影响决策与结果，不把自动验证等同于真人已经掌握。',
  transferQuestion: {
    id: 'sorting-transfer-nearly-sorted',
    prompt: '一辆货车只有 3 个相邻元素错位，其他元素都已有序。优先检查哪种算法更合适？',
    options: [
      { id: 'insertion', label: '插入排序' },
      { id: 'merge', label: '归并排序' },
      { id: 'quick-last', label: '末位基准快排' },
    ],
    answerId: 'insertion',
    explanation: '接近有序时逆序对很少，插入排序的额外比较和移动会明显减少。',
  },
  rules: [
    {
      id: 'K1',
      statement: '插入排序具有自适应性；接近有序时比较次数接近 n，而不是固定执行 n log n。',
      misconception: '任何情况下都优先选归并排序，因为它看起来“更高级”。',
    },
    {
      id: 'K2',
      statement: '固定用末位元素作基准的快排在已排序或逆序输入上会退化到平方级比较。',
      misconception: '快排平均很快，所以任何数据都能直接选末位基准快排。',
    },
    {
      id: 'K3',
      statement: '大而随机的输入上，归并排序通常以稳定的 n log n 比较数胜过平方级方法。',
      misconception: '数据量不大时随便选平方级排序，比较次数差异可以忽略。',
    },
  ],
};

function normalizeSeed(seed: number): number {
  const value = Number.isFinite(seed) ? Math.floor(seed) : 42;
  return value >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = normalizeSeed(seed) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function shuffledValues(size: number, seed: number): number[] {
  const values = Array.from({ length: size }, (_, index) => (index + 1) * 3);
  const random = seededRandom(seed);
  for (let index = values.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [values[index], values[swap]] = [values[swap], values[index]];
  }
  return values;
}

function insertionComparisons(input: readonly number[]): number {
  const values = [...input];
  let comparisons = 0;
  for (let index = 1; index < values.length; index++) {
    const current = values[index];
    let scan = index - 1;
    while (scan >= 0) {
      comparisons++;
      if (values[scan] <= current) break;
      values[scan + 1] = values[scan];
      scan--;
    }
    values[scan + 1] = current;
  }
  return comparisons;
}

function mergeComparisons(input: readonly number[]): number {
  let comparisons = 0;
  const sort = (values: readonly number[]): number[] => {
    if (values.length <= 1) return [...values];
    const middle = Math.floor(values.length / 2);
    const left = sort(values.slice(0, middle));
    const right = sort(values.slice(middle));
    const merged: number[] = [];
    let leftIndex = 0;
    let rightIndex = 0;
    while (leftIndex < left.length && rightIndex < right.length) {
      comparisons++;
      if (left[leftIndex] <= right[rightIndex]) merged.push(left[leftIndex++]);
      else merged.push(right[rightIndex++]);
    }
    while (leftIndex < left.length) merged.push(left[leftIndex++]);
    while (rightIndex < right.length) merged.push(right[rightIndex++]);
    return merged;
  };
  sort(input);
  return comparisons;
}

function quickLastComparisons(input: readonly number[]): number {
  const values = [...input];
  let comparisons = 0;
  const sort = (leftIndex: number, rightIndex: number): void => {
    if (leftIndex >= rightIndex) return;
    const pivot = values[rightIndex];
    let store = leftIndex;
    for (let scan = leftIndex; scan < rightIndex; scan++) {
      comparisons++;
      if (values[scan] <= pivot) {
        [values[store], values[scan]] = [values[scan], values[store]];
        store++;
      }
    }
    [values[store], values[rightIndex]] = [values[rightIndex], values[store]];
    sort(leftIndex, store - 1);
    sort(store + 1, rightIndex);
  };
  sort(0, values.length - 1);
  return comparisons;
}

function costsFor(values: readonly number[]): Record<KnowledgeGameMethodId, number> {
  return {
    insertion: insertionComparisons(values),
    merge: mergeComparisons(values),
    'quick-last': quickLastComparisons(values),
  };
}

function tagsFor(
  pattern: KnowledgeGamePattern,
  methodId: KnowledgeGameMethodId,
): readonly KnowledgeGameTag[] {
  if (pattern === 'nearly-sorted') {
    if (methodId === 'insertion') return ['K1:follow'];
    return ['K1:violate'];
  }
  if (pattern === 'reversed') {
    if (methodId === 'quick-last') return ['K2:violate'];
    return ['K2:follow'];
  }
  if (methodId === 'merge') return ['K3:follow'];
  return ['K3:violate'];
}

function roundFromValues(
  id: string,
  title: string,
  prompt: string,
  pattern: KnowledgeGamePattern,
  values: readonly number[],
  primaryRuleId: KnowledgeGameRuleId,
  misconceptionMethodId: KnowledgeGameMethodId,
): KnowledgeGameRound {
  const costs = costsFor(values);
  return {
    id,
    title,
    prompt,
    pattern,
    values,
    actions: ACTIONS,
    costs,
    tags: {
      insertion: tagsFor(pattern, 'insertion'),
      merge: tagsFor(pattern, 'merge'),
      'quick-last': tagsFor(pattern, 'quick-last'),
    },
    primaryRuleId,
    misconceptionMethodId,
  };
}

function bestMethod(round: KnowledgeGameRound): KnowledgeGameMethodId {
  return ACTIONS
    .map((action) => action.id)
    .sort((left, right) => round.costs[left] - round.costs[right])[0];
}

export function createKnowledgeGameSession(seed = 42): KnowledgeGameSession {
  const normalizedSeed = normalizeSeed(seed);
  const nearlySortedSize = 16;
  const nearlySorted = Array.from({ length: nearlySortedSize }, (_, index) => index + 1);
  [nearlySorted[4], nearlySorted[5]] = [nearlySorted[5], nearlySorted[4]];
  [nearlySorted[11], nearlySorted[12]] = [nearlySorted[12], nearlySorted[11]];

  const reversedSize = 20;
  const reversed = Array.from({ length: reversedSize }, (_, index) => reversedSize - index);
  const shuffled = shuffledValues(24, normalizedSeed ^ 0xa53c9e1d);

  const rounds = [
    roundFromValues(
      'nearly-sorted-truck',
      '几乎排好的冷链车',
      '这车箱子只错了两对。哪张算法牌消耗的比较次数最少？',
      'nearly-sorted',
      nearlySorted,
      'K1',
      'merge',
    ),
    roundFromValues(
      'reversed-truck',
      '完全逆序的退货车',
      '箱号从大到小，正好是最容易让末位基准快排退化的情况。',
      'reversed',
      reversed,
      'K2',
      'quick-last',
    ),
    roundFromValues(
      'shuffled-truck',
      '大件混装车',
      '24 箱顺序完全打乱。哪种方法最可能在比较次数预算内稳定完成？',
      'shuffled',
      shuffled,
      'K3',
      'insertion',
    ),
  ] satisfies KnowledgeGameRound[];

  const referenceCost = rounds.reduce((sum, round) => sum + round.costs[bestMethod(round)], 0);
  return {
    gameId: SORTING_KNOWLEDGE_GAME.id,
    courseName: SORTING_KNOWLEDGE_GAME.courseName,
    seed: normalizedSeed,
    rounds,
    referenceCost,
    budget: referenceCost + 4,
  };
}

export function knowledgeGameForCourse(
  subjectKey: string,
  courseName: string,
  stableId?: string,
): AnyKnowledgeGameDefinition | null {
  // 1) 稳定 id 优先：命中 (subjectKey + courseId) 即用，课程改名不影响绑定。
  if (stableId) {
    if (SORTING_KNOWLEDGE_GAME.courseId === stableId
      && SORTING_KNOWLEDGE_GAME.subjectKey === subjectKey) return SORTING_KNOWLEDGE_GAME;
    if (RHYTHM_KNOWLEDGE_GAME.courseId === stableId
      && RHYTHM_KNOWLEDGE_GAME.subjectKey === subjectKey) return RHYTHM_KNOWLEDGE_GAME;
  }
  // 2) 按名匹配旧路径保留（渐进迁移：未登记 courseId 的课仍按 courseName 命中，旧课不动）。
  if (subjectKey === RHYTHM_KNOWLEDGE_GAME.subjectKey && courseName === RHYTHM_KNOWLEDGE_GAME.courseName) {
    return RHYTHM_KNOWLEDGE_GAME;
  }
  return subjectKey === SORTING_KNOWLEDGE_GAME.subjectKey && courseName === SORTING_KNOWLEDGE_GAME.courseName
    ? SORTING_KNOWLEDGE_GAME
    : null;
}

/** 按稳定 gameRef 解析知识游戏，不依赖显示课程名。 */
export function knowledgeGameByRef(gameRef: string): AnyKnowledgeGameDefinition | null {
  if (gameRef === SORTING_KNOWLEDGE_GAME.gameRef) return SORTING_KNOWLEDGE_GAME;
  if (gameRef === RHYTHM_KNOWLEDGE_GAME.gameRef) return RHYTHM_KNOWLEDGE_GAME;
  return null;
}

/** 按 subjectKey + courseId 稳定绑定解析知识游戏，不依赖显示课程名。 */
export function knowledgeGameByCourse(
  subjectKey: string,
  courseId: string,
): AnyKnowledgeGameDefinition | null {
  if (!subjectKey || !courseId) return null;
  return SORTING_KNOWLEDGE_GAME.subjectKey === subjectKey
    && SORTING_KNOWLEDGE_GAME.courseId === courseId
    ? SORTING_KNOWLEDGE_GAME
    : RHYTHM_KNOWLEDGE_GAME.subjectKey === subjectKey
      && RHYTHM_KNOWLEDGE_GAME.courseId === courseId
      ? RHYTHM_KNOWLEDGE_GAME
      : null;
}

export function verifyKnowledgeGame(session: KnowledgeGameSession): KnowledgeGameVerification {
  const rules = SORTING_KNOWLEDGE_GAME.rules.map(({ id }) => {
    const round = session.rounds.find((item) => item.primaryRuleId === id);
    if (!round) {
      return {
        ruleId: id,
        offered: false,
        informedCost: 0,
        misconceptionCost: 0,
        gapRatio: 0,
        ok: false,
      };
    }
    const informedCost = round.costs[bestMethod(round)];
    const misconceptionCost = round.costs[round.misconceptionMethodId];
    const gapRatio = (misconceptionCost - informedCost) / Math.max(1, misconceptionCost);
    const offered = round.tags[round.misconceptionMethodId].includes(`${id}:violate`);
    return {
      ruleId: id,
      offered,
      informedCost,
      misconceptionCost,
      gapRatio,
      ok: offered && gapRatio >= 0.15,
    };
  });
  const offeredTags = [...new Set(session.rounds.flatMap((round) =>
    Object.values(round.tags).flat(),
  ))].sort() as KnowledgeGameTag[];
  return {
    ok: rules.every((rule) => rule.ok),
    offeredTags,
    rules,
  };
}

export function buildKnowledgeGameEvidence(
  session: KnowledgeGameSession,
  choices: readonly KnowledgeGameChoice[],
  completedAt = Date.now(),
): KnowledgeGameEvidence {
  const totalCost = choices.reduce((sum, choice) => sum + choice.cost, 0);
  const automaticVerification = verifyKnowledgeGame(session);
  const passed = automaticVerification.ok
    && choices.length === session.rounds.length
    && totalCost <= session.budget;
  return {
    version: 1,
    id: `${session.gameId}:${session.seed}:${completedAt}`,
    gameId: session.gameId,
    courseName: session.courseName,
    seed: session.seed,
    passed,
    totalCost,
    budget: session.budget,
    choices: [...choices],
    automaticVerification,
    completedAt,
  };
}

const RHYTHM_ACTIONS: readonly RhythmKnowledgeAction[] = [
  {
    id: 'eighth-rest',
    label: '八分休止',
    summary: '休止半拍，适合补上短缺口。',
    beats: 0.5,
  },
  {
    id: 'quarter-rest',
    label: '四分休止',
    summary: '休止一拍，占一个四分音符的时值。',
    beats: 1,
  },
  {
    id: 'half-rest',
    label: '二分休止',
    summary: '休止两拍，不能只看“加一个休止符”的符号数量。',
    beats: 2,
  },
  {
    id: 'none',
    label: '不再加休止',
    summary: '当前音符时值已经填满小节时使用。',
    beats: 0,
  },
] as const;

export const RHYTHM_KNOWLEDGE_GAME: RhythmKnowledgeGameDefinition = {
  id: 'rhythm-meter',
  gameRef: 'game.rhythm-meter.v1',
  kind: 'rhythm',
  title: '节拍修复台',
  subjectKey: 'music',
  courseId: 'course.music.rhythm-meter',
  courseName: '现代通用乐理',
  subjectKey: 'music',
  courseId: 'course.music.rhythm-meter',
  gameRef: 'kg.music.rhythm-meter',
  goal: '用音符时值和小节容量修复节奏谱，不被符号数量或视觉重音误导。',
  steps: ['读拍号与小节容量', '选择补全休止', '核对时值与迁移证据'],
  output: '三小节完整体、节拍误差与 R1–R3 规则证据',
  boundary: '只验证书面时值和节拍判断，不等同于真实演奏、视唱或听辨能力。',
  transferQuestion: {
    id: 'rhythm-transfer-dotted-half',
    prompt: '一个 4/4 小节里已经有一个附点二分音符，还需要多少拍才能填满？',
    options: [
      { id: 'one', label: '1 拍' },
      { id: 'two', label: '2 拍' },
      { id: 'three', label: '3 拍' },
    ],
    answerId: 'one',
    explanation: '附点二分音符等于 3 拍，4/4 小节还缺 1 拍；附点会把原时值延长一半。',
  },
  rules: [
    {
      id: 'R1',
      statement: '小节是否填满由所有音符与休止符的时值总和决定，不由符号数量决定。',
      misconception: '看到缺一个位置就随手加一个符号，没有先计算它占几拍。',
    },
    {
      id: 'R2',
      statement: '附点会把音符原时值延长一半；附点二分音符在 4/4 中占 3 拍。',
      misconception: '把附点二分音符当成普通二分音符，只按 2 拍计算。',
    },
    {
      id: 'R3',
      statement: '切分或弱拍起音改变重音位置，但不会自动改变一个完整小节的总时值。',
      misconception: '看到音符从弱拍开始，就误以为小节一定缺拍并额外补休止。',
    },
  ],
};

/**
 * gameRef 稳定引用约定（核心红线）：小写字母/数字开头，可含数字与 . _ -，≤64，全局唯一。
 * 服务端创建知识游戏工程时携带 gameRef，重复绑定应 409；shared 层只提供纯校验，供服务端与内容审计复用。
 */
export const KNOWLEDGE_GAME_REF_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
export const KNOWLEDGE_GAME_REF_MAX_LENGTH = 64;

export function isValidKnowledgeGameRef(ref: string | undefined): boolean {
  return typeof ref === 'string'
    && ref.length > 0
    && ref.length <= KNOWLEDGE_GAME_REF_MAX_LENGTH
    && KNOWLEDGE_GAME_REF_PATTERN.test(ref);
}

/** 已声明的全部知识游戏定义（gameRef / courseId 审计与按 ref 查询的数据源）。 */
export const ALL_KNOWLEDGE_GAMES: readonly AnyKnowledgeGameDefinition[] = [
  SORTING_KNOWLEDGE_GAME,
  RHYTHM_KNOWLEDGE_GAME,
];

/** 按 gameRef 取游戏定义（服务端创建工程、回写绑定时反查）。 */
export function knowledgeGameByRef(gameRef: string): AnyKnowledgeGameDefinition | null {
  return ALL_KNOWLEDGE_GAMES.find((game) => game.gameRef === gameRef) ?? null;
}

/**
 * 审计已声明游戏的稳定绑定：gameRef 必须存在、格式合法、全局唯一；courseId 若登记则唯一。
 * 返回问题列表（空即通过）——挂到内容审计 / CI，专治「绑定看似生效其实仍挂在显示名上」。
 */
export function auditKnowledgeGameRefs(
  games: readonly AnyKnowledgeGameDefinition[] = ALL_KNOWLEDGE_GAMES,
): readonly string[] {
  const errors: string[] = [];
  const refSeen = new Map<string, string>();
  const courseIdSeen = new Map<string, string>();
  for (const game of games) {
    if (!game.gameRef) {
      errors.push(`${game.id}: 缺少 gameRef`);
    } else if (!isValidKnowledgeGameRef(game.gameRef)) {
      errors.push(`${game.id}: gameRef 非法，需匹配 ${KNOWLEDGE_GAME_REF_PATTERN.source} 且 ≤${KNOWLEDGE_GAME_REF_MAX_LENGTH}：${game.gameRef}`);
    } else {
      const dup = refSeen.get(game.gameRef);
      if (dup) errors.push(`gameRef 重复：${game.gameRef}（${dup} 与 ${game.id}）`);
      else refSeen.set(game.gameRef, game.id);
    }
    if (game.courseId) {
      const dupCourse = courseIdSeen.get(game.courseId);
      if (dupCourse) errors.push(`courseId 重复绑定到多个游戏：${game.courseId}（${dupCourse} 与 ${game.id}）`);
      else courseIdSeen.set(game.courseId, game.id);
    }
  }
  return errors;
}

function rhythmTags(
  primaryRuleId: RhythmKnowledgeRuleId,
  optionId: RhythmFillOptionId,
  correctOptionId: RhythmFillOptionId,
): readonly RhythmKnowledgeTag[] {
  return [`${primaryRuleId}:${optionId === correctOptionId ? 'follow' : 'violate'}`];
}

function rhythmRound(
  id: string,
  title: string,
  prompt: string,
  meter: string,
  measureBeats: number,
  events: readonly RhythmMeasureEvent[],
  primaryRuleId: RhythmKnowledgeRuleId,
  correctOptionId: RhythmFillOptionId,
  misconceptionOptionId: RhythmFillOptionId,
): RhythmKnowledgeRound {
  const occupiedBeats = events.reduce((sum, event) => sum + event.beats, 0);
  const missingBeats = Math.max(0, measureBeats - occupiedBeats);
  const costs = Object.fromEntries(
    RHYTHM_ACTIONS.map((action) => [
      action.id,
      Math.round(Math.abs(action.beats - missingBeats) * 4),
    ]),
  ) as Record<RhythmFillOptionId, number>;
  const tags = Object.fromEntries(
    RHYTHM_ACTIONS.map((action) => [
      action.id,
      rhythmTags(primaryRuleId, action.id, correctOptionId),
    ]),
  ) as Record<RhythmFillOptionId, readonly RhythmKnowledgeTag[]>;
  return {
    id,
    title,
    prompt,
    meter,
    measureBeats,
    events,
    missingBeats,
    actions: RHYTHM_ACTIONS,
    costs,
    tags,
    primaryRuleId,
    misconceptionOptionId,
  };
}

export function createRhythmKnowledgeGameSession(seed = 42): RhythmKnowledgeGameSession {
  const normalizedSeed = normalizeSeed(seed);
  const rounds = [
    rhythmRound(
      'meter-three-quarters',
      '录音棚的第三小节',
      '这一小节已经有三个四分音符。只按总时值判断，还缺多少拍？',
      '4/4',
      4,
      [
        { label: '四分音符', beats: 1 },
        { label: '四分音符', beats: 1 },
        { label: '四分音符', beats: 1 },
      ],
      'R1',
      'quarter-rest',
      'eighth-rest',
    ),
    rhythmRound(
      'meter-dotted-half',
      '被附点拉长的小节',
      '附点二分音符不是两拍。它实际占几拍，剩余空间该补什么？',
      '4/4',
      4,
      [{ label: '附点二分音符', beats: 3 }],
      'R2',
      'quarter-rest',
      'half-rest',
    ),
    rhythmRound(
      'meter-syncopated',
      '弱拍起音的完整小节',
      '谱面从弱拍进入，但所有时值相加已经填满 4/4。还需要再补休止吗？',
      '4/4',
      4,
      [
        { label: '八分音符', beats: 0.5 },
        { label: '四分音符', beats: 1 },
        { label: '八分音符', beats: 0.5 },
        { label: '四分音符', beats: 1 },
        { label: '四分音符', beats: 1 },
      ],
      'R3',
      'none',
      'quarter-rest',
    ),
  ];
  const offset = normalizedSeed % rounds.length;
  const ordered = [...rounds.slice(offset), ...rounds.slice(0, offset)];
  const referenceCost = ordered.reduce((sum, round) =>
    sum + Math.min(...Object.values(round.costs)), 0);
  return {
    gameId: RHYTHM_KNOWLEDGE_GAME.id,
    courseName: RHYTHM_KNOWLEDGE_GAME.courseName,
    seed: normalizedSeed,
    rounds: ordered,
    referenceCost,
    budget: referenceCost,
  };
}

function bestRhythmOption(round: RhythmKnowledgeRound): RhythmFillOptionId {
  return RHYTHM_ACTIONS
    .map((action) => action.id)
    .sort((left, right) => round.costs[left] - round.costs[right])[0];
}

export function verifyRhythmKnowledgeGame(
  session: RhythmKnowledgeGameSession,
): KnowledgeGameVerification {
  const rules = RHYTHM_KNOWLEDGE_GAME.rules.map(({ id }) => {
    const round = session.rounds.find((item) => item.primaryRuleId === id);
    if (!round) {
      return {
        ruleId: id,
        offered: false,
        informedCost: 0,
        misconceptionCost: 0,
        gapRatio: 0,
        ok: false,
      };
    }
    const informedCost = round.costs[bestRhythmOption(round)];
    const misconceptionCost = round.costs[round.misconceptionOptionId];
    const gapRatio = (misconceptionCost - informedCost) / Math.max(1, misconceptionCost);
    const offered = round.tags[round.misconceptionOptionId].includes(`${id}:violate`);
    return {
      ruleId: id,
      offered,
      informedCost,
      misconceptionCost,
      gapRatio,
      ok: offered && gapRatio >= 0.5,
    };
  });
  const offeredTags = [...new Set(session.rounds.flatMap((round) =>
    Object.values(round.tags).flat(),
  ))].sort() as RhythmKnowledgeTag[];
  return {
    ok: rules.every((rule) => rule.ok),
    offeredTags,
    rules,
  };
}

export function buildRhythmKnowledgeGameEvidence(
  session: RhythmKnowledgeGameSession,
  choices: readonly RhythmKnowledgeChoice[],
  completedAt = Date.now(),
): RhythmKnowledgeGameEvidence {
  const totalCost = choices.reduce((sum, choice) => sum + choice.cost, 0);
  const automaticVerification = verifyRhythmKnowledgeGame(session);
  const passed = automaticVerification.ok
    && choices.length === session.rounds.length
    && totalCost <= session.budget;
  return {
    version: 1,
    id: `${session.gameId}:${session.seed}:${completedAt}`,
    gameId: session.gameId,
    courseName: session.courseName,
    seed: session.seed,
    passed,
    totalCost,
    budget: session.budget,
    choices: [...choices],
    automaticVerification,
    completedAt,
  };
}

export function createKnowledgeGameLearningRecord(
  game: AnyKnowledgeGameDefinition,
): KnowledgeGameLearningRecord {
  return {
    version: 1,
    gameId: game.id,
    courseName: game.courseName,
    attempts: [],
    transferAttempts: [],
  };
}

export function recordKnowledgeGameAttempt(
  record: KnowledgeGameLearningRecord | null,
  evidence: AnyKnowledgeGameEvidence,
  recordedAt = Date.now(),
): KnowledgeGameLearningRecord {
  const base = record || {
    version: 1 as const,
    gameId: evidence.gameId,
    courseName: evidence.courseName,
    attempts: [],
    transferAttempts: [],
  };
  return {
    ...base,
    gameId: evidence.gameId,
    courseName: evidence.courseName,
    attempts: [
      ...base.attempts,
      {
        attemptNumber: base.attempts.length + 1,
        evidence,
        recordedAt,
      },
    ],
  };
}

export function recordKnowledgeGameTransfer(
  record: KnowledgeGameLearningRecord,
  question: KnowledgeGameTransferQuestion,
  selectedOptionId: string,
  completedAt = Date.now(),
): KnowledgeGameLearningRecord {
  return {
    ...record,
    transferAttempts: [
      ...record.transferAttempts,
      {
        questionId: question.id,
        selectedOptionId,
        correct: selectedOptionId === question.answerId,
        completedAt,
      },
    ],
  };
}

export function summarizeKnowledgeGameLearning(
  record: KnowledgeGameLearningRecord | null,
): KnowledgeGameLearningSummary {
  const attempts = record?.attempts || [];
  const firstAttemptCost = attempts[0]?.evidence.totalCost ?? null;
  const fifthAttemptCost = attempts[4]?.evidence.totalCost ?? null;
  const transferPassed = !!record?.transferAttempts.some((attempt) => attempt.correct);
  return {
    attemptCount: attempts.length,
    firstAttemptCost,
    fifthAttemptCost,
    costImprovement: firstAttemptCost !== null && fifthAttemptCost !== null
      ? firstAttemptCost - fifthAttemptCost
      : null,
    fifthAttemptReached: attempts.length >= 5,
    transferPassed,
    complete: attempts.length >= 5 && transferPassed,
  };
}
