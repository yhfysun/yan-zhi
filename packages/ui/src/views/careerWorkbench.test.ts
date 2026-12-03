import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../..');
const WORKBENCH = readFileSync(resolve(__dirname, 'CareerWorkbench.vue'), 'utf8');
const JOB_LIST = readFileSync(resolve(__dirname, '../components/career/CareerJobList.vue'), 'utf8');
const JOB_DETAIL = readFileSync(resolve(__dirname, '../components/career/CareerJobDetail.vue'), 'utf8');
const LEAD_SWITCH = readFileSync(resolve(__dirname, '../components/career/CareerLeadSwitch.vue'), 'utf8');
const CSS = readFileSync(resolve(__dirname, '../components/career/career-workbench.css'), 'utf8');
const MODE_SWITCH = readFileSync(resolve(__dirname, '../components/MobileModeSwitch.vue'), 'utf8');
const DESKTOP_MODE_SWITCH = readFileSync(resolve(__dirname, '../components/workbench/ModeSwitcher.vue'), 'utf8');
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
    expect(MOBILE.modes).toContain('career');
    expect(MOBILE.plugins).toContain('career-mode');
    expect(MODE_SWITCH).toContain('Suitcase');
    expect(DESKTOP_MODE_SWITCH).toContain('Suitcase');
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

  it('has a purpose-built AI and manual work switch with an embedded AI workspace', () => {
    expect(LEAD_SWITCH).toContain('AI 协作');
    expect(LEAD_SWITCH).toContain('人工工作台');
    expect(LEAD_SWITCH).toContain("setLead('career'");
    expect(WORKBENCH).toContain('leadOf');
    expect(WORKBENCH).toContain('career-ai-workspace');
    expect(WORKBENCH).toContain('ChatMessageList');
    expect(WORKBENCH).toContain('ChatInputArea');
    expect(CSS).toContain('.career-ai-workspace');
    expect(CSS).toContain('.career-lead-switch');
    expect(APP).toContain("route.name !== 'career'");
    expect(WEB_TOPBAR).toContain("route.name !== 'career'");
  });

  it('keeps the core decision and evidence flow visible on both screens', () => {
    expect(JOB_LIST).toContain('高匹配');
    expect(JOB_LIST).toContain('待补证据');
    expect(JOB_DETAIL).toContain('硬性门槛');
    expect(JOB_DETAIL).toContain('要求 → 证据');
    expect(JOB_DETAIL).toContain('定制简历');
    expect(JOB_DETAIL).toContain('标记已投递');
  });

  it('provides an editable tailored-resume flow with saved versions', () => {
    const studio = readFileSync(resolve(__dirname, '../components/career/CareerResumeStudio.vue'), 'utf8');
    expect(WORKBENCH).toContain('CareerResumeStudio');
    expect(WORKBENCH).toContain('resumeVersions');
    expect(studio).toContain('保存简历版本');
    expect(studio).toContain('导出 Markdown 简历');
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
    const profileDialog = readFileSync(resolve(__dirname, '../components/career/CareerProfileDialog.vue'), 'utf8');
    expect(profileDialog).toContain('求职偏好');
    expect(profileDialog).toContain('保存偏好');
    expect(profileDialog).toContain('薪资底线');
    expect(JOB_DETAIL).toContain('重新评估');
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

  it('never offers automatic submission or sending', () => {
    const all = [WORKBENCH, JOB_LIST, JOB_DETAIL].join('\n');
    expect(all).not.toMatch(/>\s*(一键投递|自动投递|自动发送)\s*</);
    expect(all).not.toMatch(/auto-submit|auto-send/i);
    expect(all).toContain('由你确认');
    expect(all).toContain('不会自动投递');
  });
});
