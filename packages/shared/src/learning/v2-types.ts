export type LearningV2PageKey =
  | 'overview'
  | 'roadmap'
  | 'books'
  | 'lesson'
  | 'studio'
  | 'practice'
  | 'review'
  | 'coach';

export type LearningV2Course = {
  readonly name: string;
  readonly meta: string;
  /**
   * 稳定业务 id（约定格式 `course.<subject>.<topic>`）。仅供知识游戏等**业务绑定**使用，
   * 与位置派生展示 id（`subject:track:idx`，大量进度记录的存储键）互不影响：
   * 缺省即 undefined → 绑定回退按课程名匹配，旧课零改动。改课程名不会影响登记了 courseId 的课。
   */
  readonly courseId?: string;
};

export type LearningV2Track = {
  readonly name: string;
  readonly note: string;
  readonly courses: readonly LearningV2Course[];
};

export type LearningV2BookNote = {
  readonly term: string;
  readonly text: string;
};

export type LearningV2Book = {
  readonly shelf: readonly string[];
  readonly title: string;
  readonly unit: string;
  readonly kind: string;
  readonly original: string;
  readonly translation: string;
  readonly notes: readonly LearningV2BookNote[];
  readonly annotation: string;
  readonly source: string;
};

export type LearningV2Studio = {
  readonly type: string;
  readonly title: string;
  readonly task: string;
  readonly steps: readonly string[];
  readonly output: string;
  readonly boundary: string;
  readonly features: readonly string[];
};

export type LearningV2CodeLanguage =
  | 'javascript'
  | 'typescript'
  | 'html'
  | 'python'
  | 'java'
  | 'c'
  | 'cpp'
  | 'go';

export type LearningV2LessonExample = {
  readonly title: string;
  readonly language: string;
  readonly code: string;
  /** 命令或程序的预期输出；用于对照，不参与自动判分。 */
  readonly output?: string;
};

export type LearningV2StudyPoint = {
  readonly label: '重点' | '必背' | '易错' | '考点';
  readonly text: string;
  /** 绑定到五步教案中的 0-based 步骤下标。 */
  readonly stepIndex: number;
};

export type LearningV2EventSource = {
  readonly id: string;
  readonly title: string;
  readonly issuer: string;
  readonly date?: string;
  readonly url: string;
  /** 该来源在事件档案中具体用于核对什么。 */
  readonly usedFor: string;
};

export type LearningV2EventTimelineEntry = {
  readonly date: string;
  readonly title: string;
  readonly body: string;
  readonly sourceIds: readonly string[];
};

/**
 * 重大事件的独立阅读档案。课程正文只承担当前教学步骤，
 * 完整始末和材料出处由事件详情覆盖层展示。
 */
export type LearningV2EventDetail = {
  readonly id: string;
  /** 事件、制度、概念、实验或案例；未填时按重大事件处理。 */
  readonly kind?: 'event' | 'institution' | 'concept' | 'experiment' | 'case';
  readonly title: string;
  readonly period: string;
  readonly summary: string;
  readonly background: string;
  readonly timeline: readonly LearningV2EventTimelineEntry[];
  readonly outcome: string;
  readonly significance: string;
  readonly sourceCards: readonly LearningV2EventSource[];
};

/**
 * 视频学习播放通道（2026-12-29 评审定稿）：
 * - `browser`：内置小浏览器（Electron `<webview>`，复用 BrowserPanel 的 webview 引擎）打开平台原页，
 *   等同用户本人用浏览器上网课，天然带登录态、抗改版；配合主进程 CDP 可读播放器时间点/截帧/回跳。
 * - `local`：本地或开放直链视频文件，用原生 `<video>` 播放，读控能力最强。
 * `embed`（第三方 iframe 套页）只作总览卡片轻量预览的备选，不作为一等播放通道。
 */
export type LearningV2VideoChannel = 'browser' | 'local';

/** 已知可对接的视频学习平台标识；未识别归入 `other`。 */
export type LearningV2VideoPlatform =
  | 'bilibili'
  | 'smartedu-higher'
  | 'smartedu-primary'
  | 'smartedu-vocational'
  | 'smartedu-lifelong'
  | 'icourse163'
  | 'xuetangx'
  | 'khan'
  | 'ocw'
  | 'local'
  | 'other';

/**
 * 一条学习视频引用。挂在 LessonStep 上，即「本步骤配一段视频讲解」。
 * 字段设计对齐《学习模式视频学习升级方案-2026-12-28.md》§5.1，仅保留 P0 必需项。
 */
export type LearningV2VideoRef = {
  readonly channel: LearningV2VideoChannel;
  readonly platform: LearningV2VideoPlatform;
  /** 原始页面地址（browser）或视频直链/文件路径（local）。 */
  readonly url: string;
  readonly title?: string;
  readonly cover?: string;
  readonly durationSec?: number;
  /** B站分P页码 / 平台章节锚点，用于把长视频切成课时序列。 */
  readonly part?: string;
  /** 课时定位（长视频里的起止秒），回跳与进度用。 */
  readonly startSec?: number;
  readonly endSec?: number;
  /** 平台是否要求登录后才能观看（browser 模式提示用户自行登录）。 */
  readonly requireLogin?: boolean;
  /** 入口提示，如「需在打开的页面里点击『开始学习』」。 */
  readonly entryHint?: string;
};

export type LearningV2LessonStep = {
  readonly title: string;
  readonly body: string;
  readonly note: string;
  readonly objective?: string;
  readonly practice?: string;
  readonly checkpoint?: string;
  /** 手写命令、源码或追踪样例，在学习步骤正文之后原样展示。 */
  readonly example?: LearningV2LessonExample;
  /** 本步骤配套的学习视频；无则本步骤不显示视频工作台。 */
  readonly video?: LearningV2VideoRef;
};

export type LearningV2CodeLabTask = {
  readonly id: string;
  readonly title: string;
  readonly brief: string;
  readonly defaultLanguage: LearningV2CodeLanguage;
  readonly starterCode: Partial<Record<LearningV2CodeLanguage, string>>;
  readonly stdin?: string;
  readonly checkpoint: string;
};

export type LearningV2CodeLab = {
  readonly title: string;
  readonly description: string;
  readonly requiredRuntime?: 'java' | 'python' | 'node' | 'c' | 'cpp' | 'go';
  readonly runtimeLabel: string;
  readonly downloadUrl?: string;
  readonly docsUrl?: string;
  readonly installSteps: readonly string[];
  readonly languages: readonly LearningV2CodeLanguage[];
  readonly practice: LearningV2CodeLabTask;
  readonly apply: LearningV2CodeLabTask;
};

export type LearningV2Lesson = {
  readonly labels: readonly string[];
  readonly eyebrow: string;
  readonly title: string;
  readonly goal: string;
  readonly minutes: number;
  readonly steps: readonly LearningV2LessonStep[];
};

export type LearningV2Practice = {
  readonly prompt: string;
  readonly options: readonly string[];
  readonly answer: number;
  readonly explanation: string;
  readonly focus: string;
};

export type LearningV2Review = {
  readonly due: number;
  readonly mastery: number;
  readonly items: readonly string[];
};

export type LearningV2Coach = {
  readonly opening: string;
  readonly prompts: readonly string[];
};

export type LearningV2Subject = {
  readonly key: string;
  readonly name: string;
  readonly short: string;
  readonly accent: string;
  readonly tint: string;
  readonly line: string;
  readonly current: {
    readonly stage: string;
    readonly course: string;
    readonly step: string;
    readonly progress: number;
    readonly minutes: number;
  };
  readonly stats: readonly (readonly [string, string])[];
  readonly tracks: readonly LearningV2Track[];
  readonly lesson: LearningV2Lesson;
  readonly practice: LearningV2Practice;
  readonly review: LearningV2Review;
  readonly coach: LearningV2Coach;
  readonly book: LearningV2Book;
  readonly studio: LearningV2Studio;
};

export type LearningV2CatalogData = {
  readonly pages: readonly { readonly key: LearningV2PageKey; readonly label: string }[];
  readonly subjects: readonly LearningV2Subject[];
};

export type LearningV2CourseRef = LearningV2Course & {
  readonly id: string;
  readonly subjectKey: string;
  readonly subjectName: string;
  readonly trackName: string;
  /** 来自 `course.courseId` 的稳定 id（flattenCourses / packSubjectView 透传）；缺省 undefined。 */
  readonly stableId?: string;
};

export type LearningV2ExpertNote = {
  /** 条目性质：'公版古注'（逐字原文）或 '整理笔记'（依公开资料整理，非逐字引文）。 */
  readonly label: string;
  /** 真实出处：书名 + 篇目（古注），或公开资料名称/链接（整理笔记）。 */
  readonly source: string;
  /** 笔记正文：古注为逐字摘录，整理笔记为可执行的记法/方法。 */
  readonly quote: string;
};

export type LearningV2CoursePlan = {
  readonly subjectKey: string;
  readonly courseName: string;
  readonly trackName: string;
  readonly title: string;
  readonly prerequisite: string;
  readonly plainLanguageGoal: string;
  readonly guidedPractice: string;
  readonly independentPractice: string;
  readonly commonErrors: readonly string[];
  readonly sourceRefs: readonly string[];
  readonly studyPoints?: readonly LearningV2StudyPoint[];
  /** 重大事件的完整始末、关键节点和逐条来源；没有则不显示事件档案入口。 */
  readonly eventDetails?: readonly LearningV2EventDetail[];
  readonly qualityStatus: 'curated' | 'generated' | 'draft';
  /** reviewed = 已进入章节重写覆盖层并通过专项验收；structured = 仍待全量重写。 */
  readonly reviewStatus: 'reviewed' | 'structured';
  readonly steps: LearningV2Lesson['steps'];
  readonly expertNotes: readonly LearningV2ExpertNote[];
  /** 本课章节题库（选择题）；未配置时练习页回退科目综合题 + 步骤自测清单。 */
  readonly quiz: readonly LearningV2Practice[];
  /** 本课可真实编辑、运行并保存证据的代码任务。 */
  readonly codeLab?: LearningV2CodeLab;
};

export type LearningV2CuratedCoursePlan = Pick<
  LearningV2CoursePlan,
  | 'prerequisite'
  | 'plainLanguageGoal'
  | 'guidedPractice'
  | 'independentPractice'
  | 'commonErrors'
  | 'sourceRefs'
  | 'steps'
> & {
  /** reviewed = 已进入章节重写覆盖层并通过专项验收；structured = 仍待全量重写。 */
  readonly contentStatus?: 'reviewed' | 'structured';
  readonly studyPoints?: readonly LearningV2StudyPoint[];
  /** 课程级真实注解/笔记；不填则回退到科目池（v2-curated/expert-notes.ts）。 */
  readonly expertNotes?: readonly LearningV2ExpertNote[];
  readonly eventDetails?: readonly LearningV2EventDetail[];
  /** 本课章节题库；不填则练习页回退科目综合题 + 步骤自测清单。 */
  readonly quiz?: readonly LearningV2Practice[];
  /** 本课代码实验室；仅在手写并核对任务后挂接。 */
  readonly codeLab?: LearningV2CodeLab;
};

export type LearningV2SubjectView = LearningV2Subject & {
  readonly courses: readonly LearningV2CourseRef[];
};

export type LearningV2LibraryEntry = {
  readonly id: string;
  readonly subjectKey: string;
  readonly subjectName: string;
  readonly title: string;
  readonly kind: string;
  readonly original: string;
  readonly translation: string;
  readonly source: string;
  readonly readable: boolean;
};

export type LearningV2ReadingCategoryKey =
  | 'classics'
  | 'zhiguai'
  | 'web-novel'
  | 'comics'
  | 'science'
  | 'common-sense'
  | 'world-records'
  | 'trivia'
  | 'course';

export type LearningV2ReadingCollectionKey =
  | 'youth'
  | 'adult'
  | 'subject'
  | 'red'
  | 'history'
  | 'vision'
  | 'knowledge'
  | 'science'
  | 'trivia';

export type LearningV2ReadingMode = 'builtin' | 'external' | 'platform' | 'import' | 'source' | 'publication';

export type LearningV2ReadingLanguage = 'zh-Hant' | 'zh-Hans' | 'en' | 'ja' | 'mixed';

export type LearningV2ReadingAnnotation = {
  readonly term: string;
  readonly gloss: string;
  readonly kind?: 'term' | 'person' | 'place' | 'concept';
};

export type LearningV2ReaderBook = {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly language: LearningV2ReadingLanguage;
  readonly readingMode: LearningV2ReadingMode;
  readonly contentKind?: 'text' | 'comic';
  readonly assetKey?: string;
  readonly importedBookId?: string;
  readonly url?: string;
  readonly sourceId?: string;
  readonly source?: LearningV2BookSource;
  readonly bookUrl?: string;
  readonly contentUrl?: string;
  readonly publicationId?: string;
  readonly sourceName: string;
  readonly license: string;
  readonly annotations: readonly LearningV2ReadingAnnotation[];
  readonly collectionLabels?: readonly string[];
};

export type LearningV2BookSourceAccess =
  | 'public-domain'
  | 'library'
  | 'authorized-platform';

export type LearningV2BookSourceProvider = 'gutendex' | 'mediawiki';

export type LearningV2BookSourceFieldRule = {
  readonly bookList?: string;
  readonly name?: string;
  readonly author?: string;
  readonly intro?: string;
  readonly coverUrl?: string;
  readonly bookUrl?: string;
  readonly kind?: string;
  readonly wordCount?: string;
  readonly lastChapter?: string;
  readonly tocUrl?: string;
};

export type LearningV2BookSourceRule = {
  readonly searchUrl: string;
  readonly exploreUrl?: string;
  readonly ruleSearch: LearningV2BookSourceFieldRule & { readonly bookList: string };
  readonly ruleExplore?: LearningV2BookSourceFieldRule;
  readonly ruleBookInfo?: LearningV2BookSourceFieldRule;
  readonly ruleToc: {
    readonly chapterList: string;
    readonly chapterName: string;
    readonly chapterUrl: string;
  };
  readonly ruleContent: {
    readonly content: string;
    readonly replaceRegex?: string;
  };
};

export type LearningV2BookSource = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly category: LearningV2ReadingCategoryKey;
  readonly access: LearningV2BookSourceAccess;
  readonly license: string;
  readonly description: string;
  readonly provider?: LearningV2BookSourceProvider;
  readonly rule?: LearningV2BookSourceRule;
  readonly insecure?: boolean;
};

export type LearningV2ReadingEntry = {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly category: LearningV2ReadingCategoryKey;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly url: string;
  readonly license: string;
  readonly description: string;
  readonly collections: readonly LearningV2ReadingCollectionKey[];
  readonly subjects: readonly string[];
  readonly readingMode: LearningV2ReadingMode;
  readonly language: LearningV2ReadingLanguage;
  readonly assetKey?: string;
  readonly annotations: readonly LearningV2ReadingAnnotation[];
  readonly chapterCount?: number;
  readonly edition?: string;
};
