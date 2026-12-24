// 文本编码自动识别 —— 回归测试
//
// 背景（2026-09-27 用户反馈）：
//   「txt 不支持别的中文格式？电脑的软件打开正常啊，这个应用打开乱码？？」
//
// 根因：所有文本读取路径都**写死 UTF-8**——
//   Node 侧 `fsp.readFile(p,'utf-8')`、桌面 IPC 同口径、浏览器 `file.text()`、
//   Capacitor `Encoding.UTF8`、预览面板 `new TextDecoder('utf-8')`。
//   GBK/GB2312（Windows 记事本「ANSI」另存、老系统导出）的中文 txt 用 UTF-8 解
//   → 每个汉字落到非法序列 → 满屏 U+FFFD。记事本/Word 会自己猜编码，所以"电脑打开正常"。
//
// 这里锁死三件事：
//   ① 判别规则本身（UTF-8 vs GBK vs UTF-16，含 BOM 优先级）
//   ② 二进制判定**必须看字节**（引入 GB18030 兜底后 U+FFFD 判据会失效）
//   ③ 三端适配器 + 预览面板都真的接上了识别器（防"工具写好了但没人用"）

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decodeTextBytes,
  decodeTextBytesAs,
  encodeTextBytes,
  resolveEncodingName,
  SUPPORTED_ENCODINGS,
  looksBinaryBytes,
  base64ToBytes,
  encodingLabel,
} from '@yan-zhi/shared';

const REPO = resolve(__dirname, '../../../..');
const readRepo = (p: string) => readFileSync(resolve(REPO, p), 'utf8');
/** 剥注释再断言：注释里出现关键词会造成假绿/假红（本项目踩过多次） */
const strip = (s: string) =>
  s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*/gm, '');

const u8 = (...bytes: number[]) => new Uint8Array(bytes);

describe('① 编码判别规则', () => {
  it('★★ GBK 编码的中文能被正确读出（本次乱码的原始场景）', () => {
    // "中文测试" 的 GBK 字节
    const gbk = u8(0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4);
    const r = decodeTextBytes(gbk);
    expect(r.text).toBe('中文测试');
    expect(r.encoding).toBe('gb18030');
  });

  it('★★ 同样的 GBK 字节用 UTF-8 解是乱码 —— 证明「必须识别」不是多余', () => {
    const gbk = u8(0xd6, 0xd0, 0xce, 0xc4);
    const wrong = new TextDecoder('utf-8').decode(gbk);
    expect(wrong).not.toBe('中文');
    expect(wrong).toContain('\uFFFD'); // 旧行为：满屏替换符
  });

  it('★ UTF-8 中文正常识别，不会被误判成 GBK', () => {
    const utf8 = new TextEncoder().encode('这是 UTF-8 中文 ABC');
    const r = decodeTextBytes(utf8);
    expect(r.text).toBe('这是 UTF-8 中文 ABC');
    expect(r.encoding).toBe('utf-8');
  });

  it('★ 纯 ASCII 判为 UTF-8（不因"GBK 也能解"而误判）', () => {
    const r = decodeTextBytes(new TextEncoder().encode('hello world\nfoo=bar'));
    expect(r.text).toBe('hello world\nfoo=bar');
    expect(r.encoding).toBe('utf-8');
  });

  it('★★ BOM 优先于一切推断（写入方的显式声明）', () => {
    // UTF-8 BOM + 中文
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('中文')]);
    const r1 = decodeTextBytes(withBom);
    expect(r1.encoding).toBe('utf-8');
    expect(r1.text).toBe('中文'); // BOM 本身必须被剥掉，不能出现在正文里
    expect(r1.text.startsWith('\uFEFF')).toBe(false);
  });

  it('★ UTF-16 LE / BE 带 BOM 都能解（Windows 记事本「Unicode」另存）', () => {
    const le = new Uint8Array([0xff, 0xfe, 0x2d, 0x4e, 0x87, 0x65]); // 中文
    const be = new Uint8Array([0xfe, 0xff, 0x4e, 0x2d, 0x65, 0x87]);
    expect(decodeTextBytes(le)).toMatchObject({ text: '中文', encoding: 'utf-16le' });
    expect(decodeTextBytes(be)).toMatchObject({ text: '中文', encoding: 'utf-16be' });
  });

  it('★ 空文件不抛错', () => {
    expect(decodeTextBytes(u8())).toEqual({ text: '', encoding: 'utf-8' });
  });

  it('★ 按指定编码解码（显式指定优先于自动识别）', () => {
    const gbk = u8(0xd6, 0xd0, 0xce, 0xc4);
    expect(decodeTextBytesAs(gbk, 'gbk')).toBe('中文');
    expect(decodeTextBytesAs(gbk, 'GB18030')).toBe('中文');
    expect(decodeTextBytesAs(gbk, 'gb2312')).toBe('中文');
    const utf8 = new TextEncoder().encode('中文');
    expect(decodeTextBytesAs(utf8, 'utf-8')).toBe('中文');
  });

  it('★ 不认识的编码名返回 null（调用方要如实报错，不能静默按 UTF-8 读）', () => {
    const bytes = new TextEncoder().encode('hi');
    expect(decodeTextBytesAs(bytes, 'not-a-real-encoding')).toBeNull();
    expect(decodeTextBytesAs(bytes, '')).toBeNull();
  });

  it('★ base64 → 字节与原文一致（三端共用原语）', () => {
    const src = new TextEncoder().encode('中文测试 abc');
    const b64 = Buffer.from(src).toString('base64');
    expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(src));
    expect(decodeTextBytes(base64ToBytes(b64)).text).toBe('中文测试 abc');
  });

  it('★ 编码展示名贴近用户认知（GB18030 显示成 GBK）', () => {
    expect(encodingLabel('gb18030')).toBe('GBK');
    expect(encodingLabel('utf-8')).toBe('UTF-8');
    expect(encodingLabel('utf-16le')).toBe('UTF-16 LE');
  });

  it('★★ 不要把 Big5 猜成 GBK（已知局限：两者互解都不抛错，只能人工指定）', () => {
    // 这条是**反向约束**：防止有人"顺手加个 Big5 启发式"把正常 GBK 文件猜坏。
    // 判别器只有「严格 UTF-8 是否通过」这一条硬信号，Big5/GBK 无法靠它区分。
    const gbk = new TextEncoder().encode('中文');
    expect(decodeTextBytes(gbk).encoding).toBe('utf-8'); // UTF-8 能过 → 就是 UTF-8
    // Big5 字节仍可显式指定解码
    const big5 = u8(0xa4, 0xa4, 0xa5, 0x7c);
    expect(decodeTextBytesAs(big5, 'gbk')).not.toBe('中文'); // 不擅自"猜对"
  });
});

describe('② 二进制判定必须看字节（不能沿用 U+FFFD 计数）', () => {
  it('★★ NUL 字节 → 判为二进制', () => {
    expect(looksBinaryBytes(u8(0x50, 0x4b, 0x03, 0x04, 0x00, 0x01))).toBe(true);
  });

  it('★★ 真实二进制文件（PNG 头）→ 判为二进制', () => {
    // 用真实 PNG 的魔数与典型内容，而不是人造噪声
    const png = u8(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52);
    expect(looksBinaryBytes(png)).toBe(true);
  });

  it('★★ U+FFFD 计数已失效 —— 随机字节能被 GB18030 "解码成功"', () => {
    // 这是引入 GB18030 兜底后的**新增风险点**，也是不能沿用旧判据的原因：
    // 任意字节流几乎都能被 GB18030 解出来（不抛错、也不产生 U+FFFD），
    // 所以旧代码「解出多少替换符」的判据会**恒为 0** → 二进制文件被当文本渲染。
    const noise = new Uint8Array(2000);
    for (let i = 0; i < noise.length; i += 1) noise[i] = 0x81 + ((i * 37) % 0x7e);
    const utf8Fails = (() => {
      try { new TextDecoder('utf-8', { fatal: true }).decode(noise); return false; } catch { return true; }
    })();
    expect(utf8Fails, '构造的样本应当不是合法 UTF-8').toBe(true);
    // GB18030 能解成功且**没有替换符** → 证明 U+FFFD 判据在新编码下不可用
    const viaGb = new TextDecoder('gb18030', { fatal: true }).decode(noise);
    expect(viaGb.includes('\uFFFD')).toBe(false);
  });

  it('★ UTF-8 文本不误判为二进制', () => {
    expect(looksBinaryBytes(new TextEncoder().encode('中文 abc\n换行'))).toBe(false);
  });

  it('★ GBK 文本不误判为二进制（这是本次要修的核心场景）', () => {
    const gbk = u8(0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4, 0x0a, 0x41);
    expect(looksBinaryBytes(gbk)).toBe(false);
  });

  it('★ 控制符占比过高 → 二进制', () => {
    const ctrl = new Uint8Array(100);
    ctrl.fill(0x01); // 全是 C0 控制符（非 \t\n\r）
    expect(looksBinaryBytes(ctrl)).toBe(true);
  });
});

describe('③ 三端适配器必须真的接上识别器（防"写好了没人用"）', () => {
  it('★★ 服务端 node-adapter：readFile 不再写死 utf8', () => {
    const code = strip(readRepo('apps/server/src/node-adapter.ts'));
    expect(code, '缺少 decodeTextBytes 调用').toMatch(/decodeTextBytes\(/);
    // ★ 反向：不得残留 readFile(..., 'utf8') 这种写死写法
    expect(code, '★ readFile 仍写死 utf8').not.toMatch(/readFile\(filePath,\s*'utf-?8'\)/);
  });

  it('★★ 桌面端 platform：readFile 走字节 + 识别，不用写死 UTF-8 的 IPC', () => {
    const code = strip(readRepo('apps/desktop/src/platform.ts'));
    expect(code, '缺少 decodeTextBytes 调用').toMatch(/decodeTextBytes\(/);
    expect(code, '★ 仍直接调 api.fs.readFile（写死 utf-8）').not.toMatch(/return api\.fs\.readFile\(path\)/);
  });

  it('★★ Web 端 platform：不用 file.text()（写死 UTF-8）', () => {
    const code = strip(readRepo('apps/web/src/platform.ts'));
    expect(code, '缺少 decodeTextBytes 调用').toMatch(/decodeTextBytes\(/);
    expect(code, '★ 仍用 file.text()').not.toMatch(/return file\.text\(\)/);
  });

  it('★★ 移动端 platform：不用 Encoding.UTF8 直读', () => {
    const code = strip(readRepo('apps/mobile/src/platform.ts'));
    expect(code, '缺少 decodeTextBytes 调用').toMatch(/decodeTextBytes\(/);
    // 反向：readFile 体内不得再用 Encoding.UTF8
    const i = code.indexOf('async readFile(');
    expect(i, '未找到 readFile').toBeGreaterThan(0);
    const body = code.slice(i, i + 400);
    expect(body, '★ readFile 仍用 Encoding.UTF8').not.toMatch(/Encoding\.UTF8/);
  });

  it('★★ 预览面板接上识别器，并且不再裸用 TextDecoder(utf-8)', () => {
    const code = strip(readRepo('packages/ui/src/components/FilePreview.vue'));
    expect(code, '缺少 decodeTextBytes').toMatch(/decodeTextBytes\(/);
    expect(code, '缺少字节级二进制判定').toMatch(/looksBinaryBytes\(/);
    // 反向：旧的「数 U+FFFD 判二进制」helper 必须已移除
    expect(code, '★ countReplacement 仍在（U+FFFD 判据在新编码下失效）').not.toMatch(/function countReplacement/);
    expect(code, '★ 仍在裸用 TextDecoder(utf-8) 解文本').not.toMatch(/new TextDecoder\('utf-8'\)\.decode/);
  });

  it('★ 聊天附件预览也接上识别器', () => {
    const code = strip(readRepo('packages/ui/src/components/chat/AttachmentPreview.vue'));
    expect(code).toMatch(/decodeTextBytes\(/);
    expect(code, '★ 仍在裸用 TextDecoder(utf-8)').not.toMatch(/new TextDecoder\('utf-8'\)\.decode/);
  });

  it('★★ 预览面板要如实展示"非 UTF-8"编码（否则用户改完保存会以为编码莫名变了）', () => {
    const code = strip(readRepo('packages/ui/src/components/FilePreview.vue'));
    expect(code, '缺少编码徽标').toMatch(/detectedEncoding/);
    expect(code, '缺少 encodingLabel 展示').toMatch(/encodingLabel\(/);
  });

  it('★★ file_read 的 encoding 参数必须真的生效（此前声明了却无人使用）', () => {
    const code = strip(readRepo('packages/core/src/tool/builtin/file-read.ts'));
    expect(code, 'encoding 参数仍未参与读取逻辑').toMatch(/args\.encoding/);
    expect(code, '未支持按指定编码解码').toMatch(/decodeTextBytesAs\(/);
    // 显式途径要能表达 base64
    expect(code).toMatch(/'base64'/);
  });

  it('★ 二进制判定与解码原语只有一个来源（不各写一份）', () => {
    // libs 里的重复实现会让"改一处漏三处"重演：file-read 曾自带 base64ToBytes
    const code = strip(readRepo('packages/core/src/tool/builtin/file-read.ts'));
    expect(code, '★ file-read 又自带了一份 base64ToBytes').not.toMatch(/function base64ToBytes/);
    expect(code, '应从 shared 引入').toMatch(/from '@yan-zhi\/shared'/);
  });
});

describe('④ 子进程输出采集必须按字节解码（2026-10-01 「工具输出乱码」复发）', () => {
  // 背景（用户实报）：「安装包运行的任务怎么还有工具输出显示乱码的？」
  // 与 ③ 段（文件读写路径）是**两条完全不同的链路**：上一轮只修了文件读写，
  // 子进程 stdout/stderr 采集仍是 `chunk.toString()`（无参 = UTF-8）。
  //
  // Windows 下子进程按 OEM 代码页（GBK/CP936）输出：
  //   · `cmd /c echo 中文` → GBK 字节；· 无 PYTHONIOENCODING 的 Python → sys.stdout.encoding='gbk'。
  // dev 模式常正常（父进程注入了 PYTHONIOENCODING=utf-8），安装版双击启动没有 → 只有安装包复现。

  it('★★ 真实采集样本：cmd 输出的 GBK 字节能被识别（锚定实测数据，非人造）', () => {
    // 实测 `cmd.exe /c echo 中文测试 完成` 的 15 字节（含 \r\n）——直接来自探针抓取
    const cmdBytes = u8(0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4, 0x20, 0xcd, 0xea, 0xb3, 0xc9, 0x0d, 0x0a);
    const r = decodeTextBytes(cmdBytes);
    expect(r.text).toBe('中文测试 完成\r\n');
    expect(r.encoding).toBe('gb18030');
    // 反向：按 UTF-8 解必是满屏替换符（这就是用户看到的乱码）
    expect(new TextDecoder('utf-8').decode(cmdBytes)).toContain('\uFFFD');
  });

  it('★★ server 主出口：node-adapter 不再逐块 chunk.toString()，改为累积字节后统一解码', () => {
    const code = strip(readRepo('apps/server/src/node-adapter.ts'));
    // 正向：存在字节级解码出口
    expect(code, '缺少 decodeChildOutput').toMatch(/function decodeChildOutput/);
    expect(code, '采集出口未接识别器').toMatch(/decodeTextBytes\(/);
    // 反向：★ 这是本次乱码的核心 —— 不得再出现无参 chunk.toString()
    expect(code, '★ 仍在逐块 chunk.toString()（默认 utf-8，GBK 会乱码）').not.toMatch(/chunk\.toString\(\)/);
    // 反向：不得再按 utf-8 解子进程输出
    expect(code, '★ 仍在 toString(\'utf-8\') 解子进程输出').not.toMatch(/toString\(['"]utf-?8['"]\)/);
    // 输出/错误两路都要解（别只修 stdout）
    expect(code, 'stderr 未走识别器').toMatch(/decodeChildOutput\(Buffer\.concat\(errChunks\)\)/);
  });

  it('★★ server 主出口：按字节累积（多字节字符跨 chunk 不会被解坏）', () => {
    const code = strip(readRepo('apps/server/src/node-adapter.ts'));
    expect(code, '未按字节累积 stdout').toMatch(/outChunks\.push\(chunk\)/);
    expect(code, '未按字节累积 stderr').toMatch(/errChunks\.push\(chunk\)/);
  });

  it('★★ 桌面端 IPC：主进程回传原始字节（不再在 IPC 边界按 utf-8 解码）', () => {
    const code = strip(readRepo('apps/desktop/main.cjs'));
    expect(code, 'shell:exec 未回传 stdoutB64').toMatch(/stdoutB64/);
    expect(code, 'shell:exec 未回传 stderrB64').toMatch(/stderrB64/);
    // 反向：★ 把断言**限定在 shell:exec 处理块内**——main.cjs 另有 MCP stdio 协议
    //   的 `chunk.toString('utf-8')`（JSON-RPC 是 ASCII，本就该保持），
    //   全文件级断言会误伤它（本测试初版就踩了这个坑）。
    const i = code.indexOf("ipcMain.handle('shell:exec'");
    expect(i, '未找到 shell:exec 处理器').toBeGreaterThan(0);
    const j = code.indexOf("ipcMain.handle('shell:openPath'", i);
    expect(j, '未找到 shell:exec 的结束边界').toBeGreaterThan(i);
    const handler = code.slice(i, j);
    expect(handler, '★ shell:exec 仍按 utf-8 解子进程输出').not.toMatch(/toString\(['"]utf-?8['"]\)/);
  });

  it('★★ 桌面端渲染层：接上 shared 识别器解码字节', () => {
    const code = strip(readRepo('apps/desktop/src/platform.ts'));
    const i = code.indexOf('class DesktopShell');
    expect(i, '未找到 DesktopShell').toBeGreaterThan(0);
    const body = code.slice(i, i + 1400);
    expect(body, 'DesktopShell.exec 未解码字节').toMatch(/decodeTextBytes\(base64ToBytes\(/);
    expect(body, '未消费主进程的 stdoutB64').toMatch(/stdoutB64/);
  });

  it('★★ Python 侧从源头强制 UTF-8 输出（Windows 默认 gbk）', () => {
    const code = strip(readRepo('packages/core/src/tool/builtin/python-runtime.ts'));
    expect(code, '缺少 withUtf8Output').toMatch(/function withUtf8Output/);
    // runPythonCode 与 runPythonScript 两条路径都要设（漏一条就漏一类工具）
    const calls = code.match(/withUtf8Output\(env\)/g) ?? [];
    expect(calls.length, 'withUtf8Output 未在两条 Python 执行路径都调用').toBeGreaterThanOrEqual(2);
    expect(code, '未设置 PYTHONIOENCODING').toMatch(/PYTHONIOENCODING/);
    expect(code, '未设置 PYTHONUTF8').toMatch(/PYTHONUTF8/);
  });

  it('★ 不能只做文件读写那一半（两条链路都要有识别器）', () => {
    // 这条是**防回归的方向性断言**：上一轮修了 fs，却漏了 shell.exec，
    // 结果用户一个月后又在安装版看到乱码。两条链路的解码出口都必须存在。
    const fsSide = strip(readRepo('apps/server/src/node-adapter.ts'));
    // 直接锁住 fsAdapter.readFile 本体，不再依赖它恰好紧跟 helper 的 120 字符布局。
    expect(fsSide, 'fs 侧识别器丢了').toMatch(
      /async readFile\(filePath: string\)[\s\S]{0,180}decodeTextBytes/,
    );
    expect(fsSide, 'shell 侧识别器丢了').toMatch(/decodeChildOutput/);
  });
});
// ── 2026-10-21 新增：编码（写回）必须与识别配套 ──────────────────────────────
// 实报：「默认都 utf-8？gbk 也要支持啊，修改文件肯定要根据文件编码类型啊」。
// 此前只有解码侧识别，写入侧写死 utf8 ⇒ 改一次 GBK 文件，整份转成 UTF-8 且无任何提示。
describe('④ 编码写回（encodeTextBytes 与识别互逆）', () => {
  it('★★ GBK 往返：写出去的字节能被识别回原文本与原编码', () => {
    const text = 'set "JAVA_HOME=C://APP//Java//jdk-17"/r/necho 中文构建完成\r\n';
    const bytes = encodeTextBytes(text, 'gb18030');
    const back = decodeTextBytes(bytes);
    expect(back.text).toBe(text);
    expect(back.encoding).toBe('gb18030');
  });

  it('GBK 写出的字节确实不是 UTF-8（否则等于没转码）', () => {
    const bytes = encodeTextBytes('中文', 'gb18030');
    expect(Array.from(bytes.slice(0, 2))).toEqual([0xd6, 0xd0]); // 「中」的 GBK
    expect(decodeTextBytes(bytes).encoding).toBe('gb18030');
  });

  it('UTF-8 BOM 往返：withBom 写出后识别结果带 bom 标记', () => {
    const bytes = encodeTextBytes('hello 中文', 'utf-8', { withBom: true });
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const back = decodeTextBytes(bytes);
    expect(back.text).toBe('hello 中文');
    expect(back.encoding).toBe('utf-8');
    expect(back.bom).toBe('utf-8');
  });

  it('UTF-16LE / BE 往返（含 BOM 识别）', () => {
    for (const enc of ['utf-16le', 'utf-16be'] as const) {
      const bytes = encodeTextBytes('中文 ab', enc, { withBom: true });
      const back = decodeTextBytes(bytes);
      expect(back.text).toBe('中文 ab');
      expect(back.encoding).toBe(enc);
      expect(back.bom).toBe(enc);
    }
  });

  it('emoji 在 UTF-8 下完整往返（GBK 表达不了 → 降级为 ?）', () => {
    expect(decodeTextBytes(encodeTextBytes('😀 ok', 'utf-8')).text).toBe('😀 ok');
    expect(decodeTextBytes(encodeTextBytes('😀 ok', 'gb18030')).text).toBe('? ok');
  });
});

// ── 2026-10-21 扩面：用户要求「大部分编码都要支持」──────────────────────────
// 覆盖三组：Unicode / 中日韩多字节 / 单字节西文与西里尔。
// 每条都做「编码 → 自动识别 → 文本一致」的闭环，防止"能解名但写不出字节"。
describe('⑤ 编码扩面：多语种往返 + 自动识别', () => {
  const cases: Array<[string, string, string]> = [
    ['gb18030', '中文', '构建完成，请检查输出目录。'],
    ['big5', '繁体中文', '繁體中文測試，這是一個檔案，我們來看看能不能正確辨識。'],
    ['shift_jis', '日文(SJIS)', 'これは日本語のテストです。文字コードの判定を確認します。'],
    ['euc-jp', '日文(EUC)', 'これは日本語のテストです。文字コードの判定を確認します。'],
    ['euc-kr', '韩文', '한국어 테스트입니다. 인코딩 판별을 확인합니다.'],
    ['windows-1252', '西欧', 'café résumé naïve déjà vu, à bientôt.'],
    ['windows-1251', '俄文(1251)', 'Съешь же ещё этих мягких французских булок, да выпей чаю.'],
    ['koi8-r', '俄文(KOI8)', 'Съешь же ещё этих мягких французских булок, да выпей чаю.'],
    ['iso-8859-5', '俄文(8859-5)', 'Съешь же ещё этих мягких французских булок, да выпей чаю.'],
    ['ibm866', '俄文(866)', 'Съешь же ещё этих мягких французских булок, да выпей чаю.'],
  ];

  for (const [enc, label, text] of cases) {
    it(`${label}：${enc} 写出去 → 自动识别回同一编码与文本`, () => {
      const bytes = encodeTextBytes(text, enc as never);
      const back = decodeTextBytes(bytes);
      expect(back.text).toBe(text);
      expect(back.encoding).toBe(enc);
    });
  }

  it('别名归一：gbk/gb2312/ansi → gb18030；sjis/cp932 → shift_jis；latin1 → windows-1252', () => {
    expect(resolveEncodingName('GBK')).toBe('gb18030');
    expect(resolveEncodingName('gb2312')).toBe('gb18030');
    expect(resolveEncodingName('ansi')).toBe('gb18030');
    expect(resolveEncodingName('sjis')).toBe('shift_jis');
    expect(resolveEncodingName('cp932')).toBe('shift_jis');
    expect(resolveEncodingName('latin1')).toBe('windows-1252');
    expect(resolveEncodingName('Shift_JIS')).toBe('shift_jis');
    expect(resolveEncodingName('no-such-encoding')).toBeNull();
  });

  it('支持的编码数量覆盖中日韩 + 西欧/西里尔/希腊', () => {
    const list = new Set(SUPPORTED_ENCODINGS);
    for (const enc of ['utf-8', 'utf-16le', 'gb18030', 'big5', 'shift_jis', 'euc-jp', 'euc-kr', 'windows-1252', 'windows-1251', 'iso-8859-7', 'koi8-r', 'macintosh']) {
      expect(list.has(enc as never)).toBe(true);
    }
    expect(SUPPORTED_ENCODINGS.length).toBeGreaterThanOrEqual(20);
  });

  it('显式指定编码的读取接口对全部受支持编码可用（不依赖自动识别）', () => {
    const text = '繁體中文測試';
    const bytes = encodeTextBytes(text, 'big5');
    expect(decodeTextBytesAs(bytes, 'big5')).toBe(text);
    expect(decodeTextBytesAs(bytes, 'utf-8')).not.toBe(text); // 换错编码就会坏 → 说明参数真的生效
  });
});

// ── 2026-10-21 用户追问「要有自动识别能力啊」────────────────────────────────
// 实测缺口：UTF-16 文件（记事本"Unicode"存盘）在编辑器里被判成**二进制拒绝打开**，
// 因为二进制判定只查 NUL 字节，而 UTF-16 的高字节天然全是 0x00。
describe('⑥ UTF-16 自动识别与二进制判定', () => {
  const utf16le = (s: string) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]));
  const utf16be = (s: string) => {
    const le = Buffer.from(s, 'utf16le');
    const be = Buffer.alloc(le.length);
    for (let i = 0; i < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i]; }
    return new Uint8Array(Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
  };
  const utf16leNoBom = (s: string) => new Uint8Array(Buffer.from(s, 'utf16le'));
  const utf16beNoBom = (s: string) => {
    const le = Buffer.from(s, 'utf16le');
    for (let i = 0; i < le.length; i += 2) { const t = le[i]; le[i] = le[i + 1]; le[i + 1] = t; }
    return new Uint8Array(le);
  };

  it('★ UTF-16LE(带 BOM) 不再被判成二进制', () => {
    const bytes = utf16le('UTF-16 中文测试');
    expect(looksBinaryBytes(bytes)).toBe(false);
    const r = decodeTextBytes(bytes);
    expect(r.encoding).toBe('utf-16le');
    expect(r.text).toBe('UTF-16 中文测试');
    expect(r.bom).toBe('utf-16le');
  });

  it('★ 无 BOM 的 UTF-16LE / BE 也能识别（端序不能搞反）', () => {
    const le = decodeTextBytes(utf16leNoBom('无BOM的UTF16文本 abc def'));
    expect(le.encoding).toBe('utf-16le');
    expect(le.text).toBe('无BOM的UTF16文本 abc def');

    const be = decodeTextBytes(utf16beNoBom('无BOM的UTF16BE文本 abc'));
    expect(be.encoding).toBe('utf-16be');
    expect(be.text).toBe('无BOM的UTF16BE文本 abc');
  });

  it('UTF-16BE(带 BOM) 同样放行且文本正确', () => {
    const bytes = utf16be('中文 BE');
    expect(looksBinaryBytes(bytes)).toBe(false);
    expect(decodeTextBytes(bytes).text).toBe('中文 BE');
  });

  it('真二进制仍然被拒（不能被 UTF-16 判据放宽误伤）', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    expect(looksBinaryBytes(png)).toBe(true);
    const exe = new Uint8Array(64);
    exe[0] = 0x4d; exe[1] = 0x5a; exe[10] = 0x00; exe[11] = 0x01;
    expect(looksBinaryBytes(exe)).toBe(true);
  });
});
