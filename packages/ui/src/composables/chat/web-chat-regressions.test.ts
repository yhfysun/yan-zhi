import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const USE_CHAT = readFileSync(resolve(__dirname, 'useChat.ts'), 'utf8');
const CHAT_STORE = readFileSync(resolve(__dirname, '../../stores/chat.ts'), 'utf8');
const MESSAGE_LIST = readFileSync(resolve(__dirname, '../../components/chat/ChatMessageList.vue'), 'utf8');
const SERVER_INDEX = readFileSync(resolve(__dirname, '../../../../../apps/server/src/index.ts'), 'utf8');
const SERVER_DB = readFileSync(resolve(__dirname, '../../../../../apps/server/src/db.ts'), 'utf8');
const SERVER_TOOLS = readFileSync(resolve(__dirname, '../../../../../apps/server/src/routes/tools.ts'), 'utf8');
const SERVER_OCR = readFileSync(resolve(__dirname, '../../../../../apps/server/src/services/ocr.ts'), 'utf8');
const OFFICE_AGENTS = readFileSync(resolve(__dirname, '../../../../../apps/server/src/builtin-office-agents.ts'), 'utf8');
const IMAGE_TOOL = readFileSync(resolve(__dirname, '../../../../../packages/core/src/tool/builtin/image-analyze.ts'), 'utf8');
const CHAT_INPUT = readFileSync(resolve(__dirname, '../../components/chat/ChatInputArea.vue'), 'utf8');

describe('Web 聊天上传与模型选择回归', () => {
  it('发送附件时 Web 走服务器上传，不调用浏览器文件系统写盘', () => {
    // 2027-01-01：落盘链路已抽成 persistUploadedFiles（发送与追加消息入队共用唯一出口）
    const start = USE_CHAT.indexOf('async function persistUploadedFiles(');
    const end = USE_CHAT.indexOf('// dataUrl → 剥出 base64', start);
    const block = USE_CHAT.slice(start, end);

    expect(start).toBeGreaterThan(-1);
    expect(USE_CHAT).toContain('await persistUploadedFiles(convId, files)');
    expect(block).toContain('storesChatAttachmentsOnServer(adapter.platform)');
    expect(block).toContain('uploadChatAttachmentToServer(upsConvId, f)');
    expect(block).toContain('if (serverUpload)');
  });

  it('聊天附件前后端口径允许到 50MB（服务器 160MB JSON 可容纳 base64）', () => {
    expect(USE_CHAT).toContain('const maxSize = 50 * 1024 * 1024');
    expect(USE_CHAT).toContain('超过 50MB 限制');
    expect(SERVER_INDEX).toContain("express.json({ limit: '160mb' })");
  });

  it('Web 的 image_analyze 从服务器会话文件流读图，不查浏览器本地 fs', () => {
    const start = CHAT_STORE.indexOf('async function runImageAnalyze');
    const block = CHAT_STORE.slice(start, start + 5000);
    expect(block).toContain('usesServerFileStorage(adapter.platform)');
    expect(block).toContain('readConversationFileBase64(currentConvId.value, imgPath)');
    expect(block).toMatch(/if \(!serverFile\) \{[\s\S]{0,220}adapter\.fs\.exists/);
  });

  it('Web 与桌面一样支持显式 engine=ocr；普通看图仍优先视觉模型', () => {
    const start = CHAT_STORE.indexOf('async function runImageAnalyze');
    const block = CHAT_STORE.slice(start, start + 5000);
    expect(block).toContain("const allowOcrShortcut = engine === 'ocr'");
    expect(block).toContain('if (allowOcrShortcut)');
    expect(IMAGE_TOOL).toContain('普通“分析/看看/识别/描述图片”请求不要传 engine="ocr"');
    expect(SERVER_DB).toContain('【看图 · 视觉模型优先】');
    expect(SERVER_DB).toContain('禁止传 engine="ocr"');
    expect(SERVER_DB).toContain('+ IMAGE_ANALYZE_PROMPT_BLOCK');
    expect(OFFICE_AGENTS).not.toContain('先 api_tool_ocr 取文字');
    expect(OFFICE_AGENTS).toContain('先用 image_analyze（默认视觉模型）');
  });

  it('Web 上视觉候选全失败后走服务器 OCR 兜底，只发送 base64 不传服务器路径', () => {
    const start = CHAT_STORE.indexOf('async function runImageAnalyze');
    const end = CHAT_STORE.indexOf('function getMaxReActSteps', start);
    const body = CHAT_STORE.slice(start, end);

    expect(body).toContain('const visionFailures: VisionFailure[] = []');
    expect(body).toContain('visionFailures.push({ model: visionLabel(p, m), message: failMsg');
    expect(body).toContain('if (serverFile) {');
    expect(body).toContain("if (imgBase64) bodies.push({ image: imgBase64, lang: 'chi_sim+eng' });");
    expect(body).toContain('const ocr = await ocrFallback(imgPath, base64);');
    expect(body).toContain('const visionSummary = summarizeVisionFailure(visionFailures, { skipped: visionSkipped });');
    expect(CHAT_STORE).not.toContain('web: true, skipped');
  });

  it('服务器 OCR 在 hosted 网络版可用，但只收 base64 且有大小/并发/排队保护', () => {
    expect(SERVER_TOOLS).toContain('const hosted = isHostedNetworkProfile(requestExecutionProfile(req));');
    expect(SERVER_TOOLS).not.toContain('HOSTED_OCR_DISABLED');
    expect(SERVER_TOOLS).toContain('!hosted && typeof imgPath');
    expect(SERVER_TOOLS).toContain('OcrInputTooLargeError');
    expect(SERVER_TOOLS).toContain('OcrBusyError');
    expect(SERVER_OCR).toContain('YZ_OCR_MAX_INPUT_MB');
    expect(SERVER_OCR).toContain('YZ_OCR_MAX_CONCURRENCY');
    expect(SERVER_OCR).toContain('YZ_OCR_MAX_QUEUE');
  });

  it('image_analyze 用全量模型池排序，家庭电脑 VLM 优先于文本会话模型', () => {
    expect(CHAT_STORE).toContain('poolStore.modelsLoaded && poolStore.allModels.length');
    expect(CHAT_STORE).toContain('orderVisionCandidates(allModels, platformStore.platforms, currentModel)');
    expect(CHAT_STORE).toContain('for (const m of ordered)');
  });

  it('消息附件卡收到当前会话 ID，缩略图走会话文件流', () => {
    expect(MESSAGE_LIST).toContain(':conversation-id="store.currentConvId || \'\'"');
  });

  it('模型校验、发送与重生成统一读取候选池全量清单', () => {
    expect(USE_CHAT).not.toMatch(/platformStore\.models\.find\(\(m\) => m\.id === selectedModelId\.value\)/);
    expect(USE_CHAT).toMatch(/const hasModel = \(!!selectedModelId\.value && !!chatModels\.value\.find\(\(m\) => m\.id === selectedModelId\.value\)\)/);
    expect(USE_CHAT).toMatch(/let model: Model \| undefined = webMainSelection[\s\S]{0,160}: chatModels\.value\.find\(\(m\) => m\.id === selectedModelId\.value\)/);
  });

  it('会话附件专用 JSON 解析器必须挂在全局 10MB 上限之前', () => {
    const uploadParserAt = SERVER_INDEX.indexOf('files\\/upload$/');
    const globalParserAt = SERVER_INDEX.indexOf("app.use(express.json({ limit: '10mb' }))");

    expect(uploadParserAt).toBeGreaterThan(-1);
    expect(globalParserAt).toBeGreaterThan(-1);
    expect(uploadParserAt).toBeLessThan(globalParserAt);
    expect(SERVER_INDEX.slice(uploadParserAt, globalParserAt)).toContain("express.json({ limit: '160mb' })");
  });

  it('平台配置表单阻止浏览器把登录账号与密码自动填进 API URL / API Key', () => {
    for (const rel of ['../../components/PlatformConfigCard.vue', '../../components/chat/ChatDialogs.vue']) {
      const src = readFileSync(resolve(__dirname, rel), 'utf8');
      expect(src).toMatch(/name="yz-platform-api-url"[\s\S]{0,120}autocomplete="off"/);
      expect(src).toMatch(/type="password"[\s\S]{0,180}autocomplete="new-password"/);
    }
  });

  it('Web 会话不再被前端强制锁成只读，权限选项与桌面一致', () => {
    expect(CHAT_INPUT).toContain('const permissionOptions = computed(() => PERMISSION_OPTIONS)');
    expect(CHAT_INPUT).not.toContain('isNetworkEdition');
    expect(CHAT_INPUT).not.toContain("if (network && store.permissionMode !== 'readonly')");
  });

  it('服务端已落库失败错误时前端不重复追加，且认两种错误前缀', () => {
    expect(USE_CHAT).toMatch(
      /lastContent\.startsWith\('（调用失败：'\) \|\| lastContent\.startsWith\('⚠️ 任务失败：'\) \|\| hasServerGuide/,
    );
  });

  it('★ 服务端已给 [[PLATFORM_CONFIG:...]] 分步接入引导时绝不再追加「⚠️ 调用失败。」', () => {
    expect(USE_CHAT).toContain("const hasServerGuide = lastContent.includes('[[PLATFORM_CONFIG:')");
    expect(USE_CHAT).toContain('if (!hasServerGuide && (needsPlatformCard || !serverReported))');
  });
});
