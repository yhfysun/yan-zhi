import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../..');
const WORKBENCH = readFileSync(resolve(__dirname, 'CareerWorkbench.vue'), 'utf8');
const JOB_LIST = readFileSync(resolve(__dirname, '../components/career/CareerJobList.vue'), 'utf8');
const JOB_DETAIL = readFileSync(resolve(__dirname, '../components/career/CareerJobDetail.vue'), 'utf8');
const DISCOVERY = readFileSync(resolve(__dirname, '../components/career/CareerJobDiscovery.vue'), 'utf8');
const PREVIEW = readFileSync(resolve(__dirname, '../components/career/CareerDiscoveryPreview.vue'), 'utf8');
const LEAD_SWITCH = readFileSync(resolve(__dirname, '../components/workbench/WorkspaceModeSwitch.vue'), 'utf8');
const APPLICATION = readFileSync(resolve(__dirname, '../components/career/CareerApplicationDialog.vue'), 'utf8');
const COMPARE = readFileSync(resolve(__dirname, '../components/career/CareerVersionCompareDialog.vue'), 'utf8');
const REMINDER = readFileSync(resolve(__dirname, '../components/career/CareerReminderBar.vue'), 'utf8');
const IMPORT = readFileSync(resolve(__dirname, '../components/career/CareerImportDialog.vue'), 'utf8');
const BROWSER_PREVIEW = readFileSync(resolve(__dirname, '../components/career/CareerBrowserPreview.vue'), 'utf8');
const PROFILE_DIALOG = readFileSync(resolve(__dirname, '../components/career/CareerProfileDialog.vue'), 'utf8');
const TAG_EDITOR = readFileSync(resolve(__dirname, '../components/career/CareerTagEditor.vue'), 'utf8');
const AI_RECOMMENDATIONS = readFileSync(resolve(__dirname, '../components/career/CareerAiRecommendations.vue'), 'utf8');
const CHAT_PROFILE = readFileSync(resolve(__dirname, '../components/career/career-chat-profile.ts'), 'utf8');
const SOURCES = readFileSync(resolve(__dirname, '../components/career/career-sources.ts'), 'utf8');
const CAREER_SEED = readFileSync(resolve(ROOT, 'apps/server/src/plugins/career-mode/seed.ts'), 'utf8');
const CSS = readFileSync(resolve(__dirname, '../components/career/career-workbench.css'), 'utf8');
const MODE_SWITCH = readFileSync(resolve(__dirname, '../components/MobileModeSwitch.vue'), 'utf8');
const DESKTOP_MODE_SWITCH = readFileSync(resolve(__dirname, '../components/workbench/ModeSwitcher.vue'), 'utf8');
const MODE_ICONS = readFileSync(resolve(__dirname, '../components/workbench/mode-icons.ts'), 'utf8');
const APP = readFileSync(resolve(__dirname, '../App.vue'), 'utf8');
const WEB_TOPBAR = readFileSync(resolve(__dirname, '../components/WebTopBar.vue'), 'utf8');
const MODES = JSON.parse(readFileSync(resolve(ROOT, 'build/modes.catalog.json'), 'utf8'));
const PLUGINS = JSON.parse(readFileSync(resolve(ROOT, 'build/plugins.catalog.json'), 'utf8'));
const MOBILE = JSON.parse(readFileSync(resolve(ROOT, 'build/mobile.catalog.json'), 'utf8'));

describe('CareerWorkbench 双端模式', () => {
  it('registers career in desktop, plugin and mobile build catalogs', () => {
    expect(MODES.modes.career).toMatchObject({
      route: '/career',
      entry: 'views/CareerWorkbench.vue',
      pluginId: 'career-mode',
    });
    expect(PLUGINS.plugins['career-mode']).toMatchObject({
      modeKey: 'career',
      route: '/career',
    });
    expect(MOBILE.profiles.default.modes).toContain('career');
    expect(MOBILE.profiles.default.plugins).toContain('career-mode');
    expect(MODE_SWITCH).toContain('resolveModeIcon');
    expect(DESKTOP_MODE_SWITCH).toContain('resolveModeIcon');
    expect(MODE_ICONS).toContain('Suitcase');
  });

  it('uses a desktop master-detail layout and a mobile bottom sheet', () => {
    expect(WORKBENCH).toContain('career-workspace');
    expect(WORKBENCH).toContain('CareerJobList');
    expect(WORKBENCH).toContain('CareerJobDetail');
    expect(CSS).toContain('grid-template-columns: minmax(0, 1fr) 380px');
    expect(CSS).toContain('position: fixed');
    expect(CSS).toContain('translateY(calc(100% + 20px))');
    expect(CSS).toContain('min-height: 44px');
    expect(CSS).toContain('env(safe-area-inset-bottom)');
  });

  it('uses the unified stacked form switch and an embedded work-form workspace', () => {
    expect(LEAD_SWITCH).toContain('<FormStackSwitch');
    expect(LEAD_SWITCH).toContain('setForm(mode, next)');
    expect(LEAD_SWITCH).not.toContain('AI 协作');
    expect(LEAD_SWITCH).not.toContain('人工工作台');
    expect(WORKBENCH).toContain('leadOf');
    expect(WORKBENCH).toContain('career-ai-workspace');
    expect(WORKBENCH).toContain('ChatMessageList');
    expect(WORKBENCH).toContain('ChatInputArea');
    expect(CSS).toContain('.career-ai-workspace');
    expect(APP).not.toContain("route.name !== 'career'");
    expect(WEB_TOPBAR).not.toContain("route.name !== 'career'");
    expect(WORKBENCH).not.toContain('CareerLeadSwitch');
  });

  it('auto-syncs target-role jobs without repeating manual add actions', () => {
    expect(WORKBENCH).toContain('/plugin/career-mode/auto-sync');
    expect(WORKBENCH).toContain('syncTargetJobs');
    expect(WORKBENCH).toContain('autoSyncTargetRoles');
    expect(WORKBENCH).toContain('maxJobs: 0');
    expect(WORKBENCH).not.toContain('maxJobs: 8');
    expect(WORKBENCH).not.toContain('<Plus');
    expect((WORKBENCH.match(/手动导入 JD/g) || [])).toHaveLength(1);
    expect((WORKBENCH.match(/设置求职目标/g) || [])).toHaveLength(1);
  });

  it('keeps the core decision and evidence flow visible on both screens', () => {
    expect(JOB_LIST).toContain('高匹配');
    expect(JOB_LIST).toContain('待补证据');
    expect(JOB_DETAIL).toContain('硬性门槛');
    expect(JOB_DETAIL).toContain('要求 → 证据');
    expect(JOB_DETAIL).toContain('定制简历');
    expect(JOB_DETAIL).toContain('标记已投递');
    expect(JOB_DETAIL).toContain('复查状态');
  });

  it('provides an editable tailored-resume flow with saved versions', () => {
    const studio = readFileSync(resolve(__dirname, '../components/career/CareerResumeStudio.vue'), 'utf8');
    expect(WORKBENCH).toContain('CareerResumeStudio');
    expect(WORKBENCH).toContain('resumeVersions');
    expect(studio).toContain('保存简历版本');
    expect(studio).toContain('ATS PDF');
    expect(studio).toContain('DOCX');
    expect(studio).toContain('Markdown');
    expect(studio).toContain('initialVersion');
    expect(CSS).toContain('.career-resume-editor');
  });

  it('hydrates from the career API and syncs user decisions and resume versions', () => {
    expect(WORKBENCH).toContain("api.get<CareerBootstrap>('/plugin/career-mode/bootstrap')");
    expect(WORKBENCH).toContain("api.post<CareerJob>('/plugin/career-mode/jobs'");
    expect(WORKBENCH).toContain("api.patch<CareerJob>");
    expect(WORKBENCH).toContain('/evaluate');
    expect(WORKBENCH).toContain("api.put<CareerProfile>('/plugin/career-mode/profile'");
    expect(WORKBENCH).toContain("api.post<CareerResumeVersion>('/plugin/career-mode/resumes'");
    expect(WORKBENCH).toContain("api.post<CareerStory>('/plugin/career-mode/stories'");
    expect(WORKBENCH).toContain('loadLocalState()');
  });

  it('lets the learner edit career preferences and rerun rule evaluation', () => {
    expect(PROFILE_DIALOG).toContain('求职画像');
    expect(PROFILE_DIALOG).toContain('保存画像');
    expect(PROFILE_DIALOG).toContain('薪资底线');
    expect(PROFILE_DIALOG).toContain('CareerTagEditor');
    expect(PROFILE_DIALOG).toContain('个人职业经历');
    expect(PROFILE_DIALOG).toContain('添加经历');
    expect(PROFILE_DIALOG).toContain('form.targetRoles');
    expect(PROFILE_DIALOG).toContain('form.locations');
    expect(PROFILE_DIALOG).toContain('form.experiences');
    expect(TAG_EDITOR).toContain("emit('update:modelValue'");
    expect(TAG_EDITOR).toContain('移除');
    expect(CSS).toContain('.career-experience-card');
    expect(CSS).toContain('.career-tag-editor');
    expect(JOB_DETAIL).toContain('规则重评');
  });

  it('learns multiple roles, locations and career experiences from career chat', () => {
    expect(WORKBENCH).toContain('extractCareerChatHints');
    expect(WORKBENCH).toContain('mergeCareerProfileFromChat');
    expect(WORKBENCH).toContain('careerProfilePatchFromChat');
    expect(WORKBENCH).toContain('importCareerChatResumes');
    expect(WORKBENCH).toContain('fs.readFileBase64');
    expect(WORKBENCH).toContain('masterResumeText: item.parsed.text');
    expect(WORKBENCH).toContain('importedClaims');
    expect(WORKBENCH).toContain('chatStore.currentMessages');
    expect(WORKBENCH).toContain('watch(latestChatProfileSource, scheduleChatProfileLearning');
    expect(WORKBENCH).toContain("api.put<CareerProfile>('/plugin/career-mode/profile', patch)");
    expect(CHAT_PROFILE).toContain('targetRoles');
    expect(CHAT_PROFILE).toContain('locations');
    expect(CHAT_PROFILE).toContain('experiences');
    expect(CHAT_PROFILE).toContain('isCareerSyntheticPrompt');
    expect(WORKBENCH).toContain('askedCareerQuestion');
    expect(WORKBENCH).toContain('forceCareerContext');
  });

  it('lets AI proactively recommend suitable public jobs before users add them', () => {
    expect(WORKBENCH).toContain('CareerAiRecommendations');
    expect(WORKBENCH).toContain('/plugin/career-mode/recommendations');
    expect(WORKBENCH).toContain('requestAiRecommendations');
    expect(WORKBENCH).toContain('recommendationRequested');
    expect(WORKBENCH).toContain('openAiRecommendations');
    expect(WORKBENCH).toContain('showAiRecommendations');
    expect(WORKBENCH).toContain("discoverySort.value = 'match'");
    expect(AI_RECOMMENDATIONS).toContain('AI 帮我筛选适合的岗位');
    expect(AI_RECOMMENDATIONS).toContain('加入漏斗');
    expect(AI_RECOMMENDATIONS).toContain('job.ai?.reason');
  });

  it('does not force a collaboration job and lets AI clarify ambiguous career goals', () => {
    expect(WORKBENCH).not.toContain('协作岗位');
    expect(WORKBENCH).not.toContain('career-ai-job-select');
    expect(WORKBENCH).not.toContain('<select v-model="selectedJobId"');
    expect(WORKBENCH).toContain("const aiContextJobId = ref('')");
    expect(WORKBENCH).toContain('job.id === aiContextJobId.value');
    expect(WORKBENCH).toContain('aiContextJob');
    expect(WORKBENCH).toContain('直接说说你想找什么工作');
    expect(WORKBENCH).toContain('目标岗位、地点、薪资或经历没说清也没关系，我会继续问');
    expect(WORKBENCH).toContain('帮我找适合的工作');
    expect(WORKBENCH).toContain('clearAiJobContext');
    expect(CAREER_SEED).toContain('不要求用户先选择一个“协作岗位”');
    expect(CAREER_SEED).toContain('ask_user');
    expect(CAREER_SEED).toContain('1-3 个最关键的问题');
    expect(CAREER_SEED).toContain('必须先实际读取文件正文再分析');
    expect(CAREER_SEED).toContain('office_read');
    expect(CAREER_SEED).toContain('工作台会自动把可解析的简历附件同步到求职画像');
  });

  it('keeps career dialogs below the app title bar and scrolls their body internally', () => {
    expect(CSS).toContain('--career-dialog-surface: #fff');
    expect(CSS).toContain('background: var(--career-dialog-surface, #fff)');
    expect(CSS).toContain('inset: 56px 0 0');
    expect(CSS).toContain('max-height: min(calc(100dvh - 72px), 840px)');
    expect(CSS).toContain('max-height: calc(100dvh - 64px)');
    expect(CSS).toContain('.career-ai-workspace .career-ai-chat');
    expect(CSS).toContain('order: 1');
    expect(CSS).toContain('.career-page.is-ai-workspace:not(.is-discovery-view) .career-page-heading');
    expect(WORKBENCH).toContain('career-mobile-profile-button');
  });

  it('persists a reusable evidence ledger and feeds it into tailored resumes', () => {
    const claimDialog = readFileSync(resolve(__dirname, '../components/career/CareerClaimDialog.vue'), 'utf8');
    const vault = readFileSync(resolve(__dirname, '../components/career/CareerResumeVault.vue'), 'utf8');
    expect(claimDialog).toContain('新增履历证据');
    expect(claimDialog).toContain('允许用于');
    expect(vault).toContain('claims');
    expect(vault).toContain("$emit('add-claim')");
    expect(WORKBENCH).toContain("api.post<CareerClaim>('/plugin/career-mode/claims'");
    expect(WORKBENCH).toContain("claim.allowedIn.includes('resume')");
  });

  it('supports ATS PDF, DOCX and Markdown exports from the current draft', () => {
    const studio = readFileSync(resolve(__dirname, '../components/career/CareerResumeStudio.vue'), 'utf8');
    expect(studio).toContain('/resumes/export/pdf');
    expect(studio).toContain('Packer.toBlob');
    expect(studio).toContain('ATS PDF');
    expect(studio).toContain('DOCX');
    expect(studio).toContain('downloadBlob');
    expect(studio).toContain('/resumes/verify');
    expect(studio).toContain('verification.passed');
    expect(studio).toContain('发现需要修正的高风险事实');
  });

  it('supports batch evaluation, follow-up timelines and editable interview stories', () => {
    expect(WORKBENCH).toContain('/jobs/evaluate-batch-async');
    expect(WORKBENCH).toContain('batchEvaluating');
    expect(WORKBENCH).toContain('CareerFollowUpDialog');
    expect(WORKBENCH).toContain('CareerStoryDialog');
    expect(JOB_DETAIL).toContain('设置跟进');
    expect(JOB_DETAIL).toContain('下一步与时间线');
    const storyDialog = readFileSync(resolve(__dirname, '../components/career/CareerStoryDialog.vue'), 'utf8');
    expect(storyDialog).toContain('Situation');
    expect(storyDialog).toContain('Reflection');
    expect(storyDialog).toContain('保存故事');
  });

  it('adds validated AI evaluation, application materials and version recovery', () => {
    expect(WORKBENCH).toContain('/evaluate-ai');
    expect(WORKBENCH).toContain('AI 深评');
    expect(APPLICATION).toContain('/applications/generate');
    expect(APPLICATION).toContain('/applications/template');
    expect(APPLICATION).toContain('复制草稿');
    expect(APPLICATION).toContain('不自动发送');
    expect(APPLICATION).toContain('/applications/export/pdf');
    expect(APPLICATION).toContain('Packer.toBlob');
    expect(APPLICATION).toContain('FileDown');
    expect(WORKBENCH).toContain('CareerVersionCompareDialog');
    expect(COMPARE).toContain('恢复会创建新版本');
    expect(COMPARE).toContain('restore');
    expect(CSS).toContain('.career-compare-columns');
  });

  it('schedules real due reminders and exposes them in the workbench', () => {
    expect(WORKBENCH).toContain('/reminders/due');
    expect(WORKBENCH).toContain('/reminders/ack');
    expect(WORKBENCH).toContain('pollReminders');
    expect(REMINDER).toContain('求职到期提醒');
    expect(REMINDER).toContain('全部知道了');
    expect(REMINDER).toContain('开启系统提醒');
    expect(CSS).toContain('.career-reminder-bar');
    expect(WORKBENCH).toContain('scheduleCareerNotifications');
  });

  it('supports master-resume import and full career archive tools', () => {
    expect(WORKBENCH).toContain('extractResumeText');
    expect(WORKBENCH).toContain('parseResumeText');
    expect(WORKBENCH).toContain('/plugin/career-mode/export');
    expect(WORKBENCH).toContain('/plugin/career-mode/import');
    expect(WORKBENCH).toContain('/plugin/career-mode/jobs/import-url');
    expect(WORKBENCH).toContain('/plugin/career-mode/data');
    const vault = readFileSync(resolve(__dirname, '../components/career/CareerResumeVault.vue'), 'utf8');
    expect(vault).toContain('导入主简历');
    const analytics = readFileSync(resolve(__dirname, '../components/career/CareerAnalytics.vue'), 'utf8');
    expect(analytics).toContain('导出档案');
    expect(analytics).toContain('清空数据');
  });

  it('provides official, graduate, civil-service and login-based recruitment channels', () => {
    expect(SOURCES).toContain('国家大学生就业服务平台');
    expect(SOURCES).toContain('中国公共招聘网');
    expect(SOURCES).toContain('国聘');
    expect(SOURCES).toContain('国家公务员局');
    expect(SOURCES).toContain('BOSS 直聘');
    expect(SOURCES).toContain('智联招聘');
    expect(IMPORT).toContain('读取当前浏览器页');
    expect(IMPORT).toContain('在右侧预览登录并打开');
    expect(IMPORT).toContain('Cookie 只保存在隔离分区');
    expect(IMPORT).toContain('/sources/${feedSourceId.value}/jobs');
    expect(SOURCES).toContain('mohrss-public');
    expect(IMPORT).toContain('公开岗位库');
    expect(IMPORT).toContain('查询结果自动同步');
    expect(IMPORT).toContain('/plugin/career-mode/auto-sync');
    expect(IMPORT).toContain('jobs-synced');
    expect(IMPORT).toContain('browserView.action(tabId, \'get_page_content\'');
    expect(BROWSER_PREVIEW).toContain('browserRuntimeStore.showFor');
    expect(WORKBENCH).toContain('CareerBrowserPreview');
    expect(WORKBENCH).toContain('chatStore.openBrowserUrl');
    expect(WORKBENCH).not.toContain("path: '/browser'");
    expect(WORKBENCH).toContain('/plugin/career-mode/auto-sync');
    expect(WORKBENCH).toContain('AI 自动同步岗位');
    expect(WORKBENCH).toContain('/plugin/career-mode/discovery');
    expect(WORKBENCH).toContain('loadDiscovery');
    expect(WORKBENCH).toContain('CareerDiscoveryPreview');
    expect(WORKBENCH).toContain('openDiscoveryPreview');
    expect(WORKBENCH).toContain('is-discovery-view');
    expect(DISCOVERY).toContain('岗位发现');
    expect(DISCOVERY).toContain('全部平台');
    expect(DISCOVERY).toContain("emit('preview', job)");
    expect(PREVIEW).toContain('加入职位漏斗');
    expect(PREVIEW).toContain('用 AI 协作');
    expect(PREVIEW).toContain('去原平台');
    expect(PREVIEW).toContain('displayTags');
    expect(CSS).toContain('.career-page.is-discovery-view');
    expect(CSS).toContain('.career-page.is-ai-workspace');
    expect(CSS).toContain('.career-funnel-discovery');
    expect(CSS).toContain('overflow-y: auto');
    expect(WORKBENCH).toContain('syncTargetJobs');
    expect(CSS).toContain('.career-ai-sync-state');
  });

  it('keeps recruitment import in the workbench and on the shared visual scale', () => {
    expect(IMPORT).not.toContain('<Teleport');
    expect(IMPORT).not.toContain('aria-modal="true"');
    expect(IMPORT).toContain('career-import-inline');
    expect(WORKBENCH).toContain('class="career-import-workspace"');
    expect(WORKBENCH).toContain('class="career-page-heading"');
    expect(CSS).toContain('.career-import-workspace');
    expect(CSS).toContain('.career-browser-preview');
    expect(CSS).toContain('.career-page-head h1');
    expect(CSS).toContain('font-size: 15px');
    expect(CSS).toContain('.career-feed-auto-label');
  });

  it('never offers automatic submission or sending', () => {
    const all = [WORKBENCH, JOB_LIST, JOB_DETAIL].join('\n');
    expect(all).not.toMatch(/>\s*(一键投递|自动投递|自动发送)\s*</);
    expect(all).not.toMatch(/auto-submit|auto-send/i);
    expect(all).toContain('由你确认');
    expect(all).toContain('不会自动投递');
  });

  it('ships mock-interview studio on desktop grid and mobile single column (2026-12-31)', () => {
    const STUDIO = readFileSync(resolve(__dirname, '../components/career/CareerInterviewStudio.vue'), 'utf8');
    // 桌面三栏；移动单列 + 44px 触控 + 安全区让位（career-page 口径）
    expect(CSS).toContain('.career-interview-layout');
    expect(CSS).toContain('grid-template-columns: minmax(280px, 340px) minmax(0, 1fr)');
    expect(CSS).toContain('min-height: calc(100dvh - 200px)');
    expect(CSS).toContain('.career-interview-card');
    expect(CSS).toContain('@media (max-width: 900px)');
    const mobileIdx = CSS.indexOf('@media (max-width: 900px)', CSS.indexOf('.career-interview-layout'));
    expect(mobileIdx, '★ 面试组件缺 900px 移动断点').toBeGreaterThan(-1);
    const mobileBlock = CSS.slice(mobileIdx);
    expect(mobileBlock).toContain('.career-interview-layout');
    expect(mobileBlock).toContain('grid-template-columns: 1fr');
    expect(mobileBlock).toContain('min-height: 44px');
    expect(STUDIO).toContain('career-interview-answer');
    expect(STUDIO).toContain('career-interview-retro');
    expect(WORKBENCH).toContain('CareerInterviewStudio');
    expect(WORKBENCH).toContain("activeTab === 'interview'");
  });
});
