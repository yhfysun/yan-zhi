/**
 * 实例隔离单测（apps/desktop/instance.cjs）。
 *
 * ★★★ 为什么必须测（2026-09-27 用户报障：
 *   「我都安装好了这个软件了，但是你在修改代码的时候这个软件还会变化？」）：
 *   安装包本体是静态的，真因是**开发版与安装版共用运行期资源** ——
 *   旧版 dev 编排器把「正在运行的正式版」列入可杀名单并强杀，再用自己的后端占用同一端口，
 *   于是安装版窗口前端虽旧、所有 /api 请求却打到开发版后端。
 *
 *   修法 = 让两个实例在**端口 / 数据目录 / 实例标识**三处都分开。
 *   这三处都属于「写错不报错、只在真机表现为串台」的类型（静默失效），
 *   所以必须有守门断言把它们钉住，而不是靠"我改过了"。
 *
 * 运行：node --test apps/desktop/test/instance.test.cjs
 */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const inst = require('../instance.cjs');
// 本文件在 apps/desktop/test/ → 仓库根要上溯三层
const ROOT = path.resolve(__dirname, '..', '..', '..');

describe('端口解析：共享正式库，但正式 3001 / dev 3002 必须错开', () => {
  test('生产（无 env）用 3001', () => {
    assert.strictEqual(inst.resolveApiPort({}), inst.DEFAULT_API_PORT);
    assert.strictEqual(inst.resolveApiPort({}), 3001);
  });

  test('★ 开发实例（YANZHI_DEV_INSTANCE=1）固定使用 3002', () => {
    const p = inst.resolveApiPort({ YANZHI_DEV_INSTANCE: '1' });
    assert.strictEqual(p, inst.DEV_API_PORT);
    assert.strictEqual(p, 3002);
    assert.notStrictEqual(inst.DEV_API_PORT, inst.DEFAULT_API_PORT,
      'dev 与正式版共用 data.db，但端口必须错开');
  });

  test('★ dev 显式传 3001 也必须被拒绝，回落 3002', () => {
    assert.strictEqual(
      inst.resolveApiPort({ YANZHI_DEV_INSTANCE: '1', YANZHI_API_PORT: '3001' }),
      3002,
    );
    assert.strictEqual(inst.resolveDevApiPort({ YANZHI_API_PORT: '3001' }), 3002);
  });

  test('显式 YANZHI_API_PORT 优先于实例默认（临时并存时用它错开）', () => {
    assert.strictEqual(inst.resolveApiPort({ YANZHI_API_PORT: '4001' }), 4001);
    assert.strictEqual(inst.resolveApiPort({ YANZHI_DEV_INSTANCE: '1', YANZHI_API_PORT: '4001' }), 4001);
  });

  test('非法端口值回落实例默认，不得透传（写错端口不能变成监听随机口）', () => {
    for (const bad of ['abc', '0', '-1', '70000', '1.5', ' ', '', null, undefined]) {
      assert.strictEqual(
        inst.resolveApiPort({ YANZHI_API_PORT: bad }),
        inst.DEFAULT_API_PORT,
        `YANZHI_API_PORT=${String(bad)} 应回落默认`
      );
      assert.strictEqual(
        inst.resolveApiPort({ YANZHI_DEV_INSTANCE: '1', YANZHI_API_PORT: bad }),
        inst.DEV_API_PORT,
        `dev 下 YANZHI_API_PORT=${String(bad)} 应回落 dev 默认`
      );
    }
  });

  test('边界值 1 / 65535 合法', () => {
    assert.strictEqual(inst.resolveApiPort({ YANZHI_API_PORT: '1' }), 1);
    assert.strictEqual(inst.resolveApiPort({ YANZHI_API_PORT: '65535' }), 65535);
  });

  test('模式专包可用独立默认端口；显式 YANZHI_API_PORT 仍优先', () => {
    assert.strictEqual(inst.resolveApiPort({}, { defaultPort: 3105 }), 3105);
    assert.strictEqual(inst.resolveApiPort({ YANZHI_API_PORT: '4999' }, { defaultPort: 3105 }), 4999);
    assert.strictEqual(inst.resolveApiPort({ YANZHI_DEV_INSTANCE: '1' }, { defaultPort: 3105 }), 3002);
  });
});

describe('模式专包应用身份：与全模式包/其它模式包隔离', () => {
  const MODE_IDENTITY = {
    target: 'ops',
    mode: 'ops',
    label: '运维模式',
    displayName: '言智·运维',
    productName: 'yan-zhi-ops',
    appId: 'com.yanzhi.desktop.mode.ops',
    guid: '11111111-2222-5333-8444-555555555555',
    executableName: 'yan-zhi-ops',
    userDataName: 'yan-zhi-ops',
    sharedDataName: 'yan-zhi-ops',
    apiPort: 3105,
    shortcutName: '言智·运维',
    firewallRuleName: 'yan-zhi-backend-ops',
    modePackage: true,
    allowLegacyMigration: false,
    skipPluginFrontend: true,
  };
  const cfg = { identity: MODE_IDENTITY };

  test('打包版读取 edition.json.identity；dev 恒忽略并保持 yan-zhi', () => {
    const prod = inst.resolveAppIdentity({ isDev: false, editionConfig: cfg });
    assert.strictEqual(prod.appId, 'com.yanzhi.desktop.mode.ops');
    assert.strictEqual(prod.userDataName, 'yan-zhi-ops');
    assert.strictEqual(prod.apiPort, 3105);
    assert.strictEqual(prod.allowLegacyMigration, false);
    const dev = inst.resolveAppIdentity({ isDev: true, editionConfig: cfg });
    assert.strictEqual(dev.appId, 'com.yanzhi.desktop');
    assert.strictEqual(dev.userDataName, 'yan-zhi');
    assert.strictEqual(dev.apiPort, 3001);
  });

  test('损坏的 userData 名不会造成路径穿越', () => {
    const got = inst.resolveAppIdentity({
      isDev: false,
      editionConfig: { identity: { ...MODE_IDENTITY, userDataName: '../../evil' } },
    });
    assert.strictEqual(got.userDataName, 'yan-zhi');
  });

  test('模式专包 userData / shared 都按身份隔离，且不从全模式包复制数据', () => {
    const d = inst.resolveUserDataDirs('C:\\Fake\\Roaming', false, MODE_IDENTITY);
    assert.strictEqual(d.userData, path.join('C:\\Fake\\Roaming', 'yan-zhi-ops'));
    assert.strictEqual(d.shared, path.join('C:\\Fake\\Roaming', 'yan-zhi-ops'));
    assert.strictEqual(d.seedFrom, null);
  });

  test('端口清理只认当前包 exe，不误杀其它模式专包', () => {
    const opsInfo = {
      name: 'yan-zhi-ops.exe',
      commandLine: '"C:\\Program Files\\yan-zhi-ops\\yan-zhi-ops.exe" resources/server/dist/apps/server/src/index.js',
    };
    const devInfo = {
      name: 'yan-zhi-dev.exe',
      commandLine: '"C:\\Program Files\\yan-zhi-dev\\yan-zhi-dev.exe" resources/server/dist/apps/server/src/index.js',
    };
    assert.strictEqual(
      inst.looksLikeYanzhiServerProcess(opsInfo, { executableNames: ['yan-zhi-ops'] }),
      true,
    );
    assert.strictEqual(
      inst.looksLikeYanzhiServerProcess(devInfo, { executableNames: ['yan-zhi-ops'] }),
      false,
    );
    assert.strictEqual(
      inst.looksLikeYanzhiServerProcess({
        name: 'yan-zhi.exe',
        commandLine: '"C:\\Program Files\\yan-zhi\\yan-zhi.exe" resources/server/dist/apps/server/src/index.js',
      }, { executableNames: ['yan-zhi-ops'] }),
      false,
      '模式专包不能把全模式包的 yan-zhi.exe 当自己',
    );
  });
});

describe('实例判定：判据是显式环境变量而非 app.isPackaged', () => {
  test('YANZHI_DEV_INSTANCE=1 → 开发实例', () => {
    assert.strictEqual(inst.isDevInstance({ YANZHI_DEV_INSTANCE: '1' }), true);
  });

  test('缺省 / 其它值 → 生产实例', () => {
    for (const v of [undefined, '', '0', 'true', 'yes', null]) {
      assert.strictEqual(inst.isDevInstance({ YANZHI_DEV_INSTANCE: v }), false, `值 ${String(v)} 不应判为开发实例`);
    }
  });

  test('★ Electron userData 必须分开（避免单实例锁与 UI 状态互相顶掉）', () => {
    assert.strictEqual(inst.userDataName(false), 'yan-zhi');
    assert.strictEqual(inst.userDataName(true), 'yan-zhi-dev');
    assert.notStrictEqual(inst.userDataName(true), inst.userDataName(false));
  });
});

describe('目录解析：状态隔离，大文件缓存共用', () => {
  const APP_DATA = 'C:\\Fake\\Roaming';

  test('生产实例：userData 与共享目录重合', () => {
    const d = inst.resolveUserDataDirs(APP_DATA, false);
    assert.strictEqual(d.userData, path.join(APP_DATA, 'yan-zhi'));
    assert.strictEqual(d.shared, path.join(APP_DATA, 'yan-zhi'));
    assert.strictEqual(d.seedFrom, null, '生产实例不应从任何地方引导复制');
  });

  test('★ 开发实例：UI userData 与 data.db 默认独立，可与安装版同时运行', () => {
    const d = inst.resolveUserDataDirs(APP_DATA, true);
    assert.strictEqual(d.userData, path.join(APP_DATA, 'yan-zhi-dev'));
    assert.strictEqual(d.shared, path.join(APP_DATA, 'yan-zhi'));
    assert.strictEqual(d.seedFrom, path.join(APP_DATA, 'yan-zhi'));
    assert.strictEqual(
      inst.resolveServerDataDir(APP_DATA, true),
      path.join(APP_DATA, 'yan-zhi-dev', 'server-data'),
      'dev 默认 DATA_DIR 必须独立，才能与安装版同时运行',
    );
  });

  test('★ 显式 YANZHI_DEV_SHARE_DB=1 时才共享正式 data.db', () => {
    assert.strictEqual(
      inst.resolveServerDataDir(APP_DATA, true, null, { YANZHI_DEV_SHARE_DB: '1' }),
      path.join(APP_DATA, 'yan-zhi', 'server-data'),
    );
    assert.strictEqual(
      inst.resolveServerDataDir(APP_DATA, true, null, { YANZHI_DEV_SHARE_DB: '0' }),
      path.join(APP_DATA, 'yan-zhi-dev', 'server-data'),
    );
  });

  test('共享目录恒为生产目录名（与实例无关）', () => {
    assert.strictEqual(inst.sharedDataName(), 'yan-zhi');
  });

  test('生产仍按自身 userData 组装正式数据库目录', () => {
    assert.strictEqual(
      inst.resolveServerDataDir(APP_DATA, false),
      path.join(APP_DATA, 'yan-zhi', 'server-data'),
    );
    assert.strictEqual(inst.sharedDataName(), inst.DEFAULT_USERDATA_NAME);
  });
});

describe('后端构建身份：升级后不得静默复用旧后端', () => {
  test('构建 ID 包含版本、asar 大小和修改时间', () => {
    assert.strictEqual(
      inst.makeServerBuildId('0.1.0', 1234, 5678.9),
      'yan-zhi-server:0.1.0:1234:5678',
    );
  });

  test('★ 旧版健康接口没有 buildId 时必须判为不兼容', () => {
    assert.strictEqual(inst.isCompatibleServerHealth({ ok: true }, 'new-build'), false);
    assert.strictEqual(inst.isCompatibleServerHealth({ ok: true, app: 'yan-zhi-server' }, 'new-build'), false);
  });

  test('只有同一构建的言智后端可复用', () => {
    assert.strictEqual(inst.isCompatibleServerHealth({
      ok: true, app: 'yan-zhi-server', buildId: 'new-build',
    }, 'new-build'), true);
    assert.strictEqual(inst.isCompatibleServerHealth({
      ok: true, app: 'yan-zhi-server', buildId: 'old-build',
    }, 'new-build'), false);
  });

  test('★ 只把言智安装目录/本仓 dev 后端识别为可清理进程', () => {
    assert.strictEqual(inst.looksLikeYanzhiServerProcess({
      name: 'yan-zhi.exe',
      commandLine: '"C:\\Program Files\\yan-zhi\\yan-zhi.exe" "C:\\Program Files\\yan-zhi\\resources\\server\\dist\\apps\\server\\src\\index.js"',
    }), true);
    assert.strictEqual(inst.looksLikeYanzhiServerProcess({
      name: 'node.exe',
      commandLine: 'node C:\\work\\ai-assistant\\node_modules\\tsx\\dist\\cli.mjs src/index.ts',
    }), true);
    assert.strictEqual(inst.looksLikeYanzhiServerProcess({
      name: 'node.exe',
      commandLine: 'node C:\\other-service\\server.js',
    }), false);
  });
});

describe('静态守门：源码里不得再出现「把正式版列入可杀名单」', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  /** 剥注释 —— 本项目已多次踩「断言命中注释」导致假红/假绿 */
  const strip = (s) =>
    // ★ 块注释必须以空白/行首开头才剥离：模板里的 glob 字面量（如 accept="image/*"）会把
    //   12KB 模板连到下一个 */ 全吃掉，LOCAL_API_BASE 断言因此误红（2026-10-25 修复）。
    s.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1').replace(/^[ \t]*\/\/.*$/gm, '');

  test('dev.mjs 的 SAFE_TO_KILL 不含 yan-zhi / 言智', () => {
    const src = strip(read('bin/dev.mjs'));
    const m = /const SAFE_TO_KILL\s*=\s*(\/.*?\/i)/.exec(src);
    assert.ok(m, '未找到 SAFE_TO_KILL 声明');
    const re = m[1];
    // 这是本次 bug 的根因：正式版被当成"残留进程"杀掉
    assert.ok(!/yan-zhi/i.test(re), `SAFE_TO_KILL 不得含 yan-zhi（否则启动 dev 会杀掉用户正在用的正式版）：${re}`);
    assert.ok(!/言智/.test(re), `SAFE_TO_KILL 不得含 言智：${re}`);
    // 仍需保留 dev 工具链
    for (const name of ['node', 'electron', 'tsx', 'vite']) {
      assert.ok(new RegExp(name).test(re), `SAFE_TO_KILL 应保留 ${name}`);
    }
  });

  test('★ dev.mjs 的端口治理走 instance.cjs，固定 dev=3002', () => {
    const src = strip(read('bin/dev.mjs'));
    assert.match(src, /freePort\(\s*DEV_API_PORT/, '应按 DEV_API_PORT 清理 dev 残留');
    assert.match(src, /waitForPort\(\s*DEV_API_PORT/, '应探测 DEV_API_PORT 就绪');
    assert.match(src, /guardProductionPort\(\s*DEV_API_PORT/, '应按 DEV_API_PORT 守卫正式版占用');
    assert.match(src, /const DEV_API_PORT\s*=\s*inst\.resolveDevApiPort\(/, 'dev 端口必须走 instance.cjs');
    assert.doesNotMatch(src, /const DEV_API_PORT\s*=\s*3001/, 'dev.mjs 不得把 dev 端口写回 3001');
    assert.strictEqual(inst.DEV_API_PORT, 3002);
  });

  test('dev.mjs 启动 Electron 时注入独立端口、正式库与 dev userData', () => {
    const src = strip(read('bin/dev.mjs'));
    assert.match(src, /YANZHI_DEV_INSTANCE\s*=\s*'1'/, 'dev 必须注入 YANZHI_DEV_INSTANCE=1');
    assert.match(src, /YANZHI_API_PORT\s*=\s*String\(DEV_API_PORT\)|YANZHI_API_PORT\s*=\s*'3002'/, 'dev 必须下发 YANZHI_API_PORT');
    assert.match(src, /electronEnv\.DATA_DIR\s*=\s*DEV_DATA_DIR/, 'dev 必须下发正式库 DATA_DIR');
    assert.doesNotMatch(src, /server-instance\.lock|liveServerDataLock/, 'dev 启动不得再被后端独占文件锁拦住');
  });

  test('★ 其余 dev 启动入口同样使用 3002 与正式库', () => {
    const serverDev = strip(read('apps/server/scripts/dev.cjs'));
    assert.match(serverDev, /inst\.resolveDevApiPort\(process\.env\)/, 'dev:server 必须走 instance 端口规则');
    assert.match(serverDev, /PORT:\s*String\(DEV_API_PORT\)/, 'dev:server 必须监听 dev 端口');
    assert.match(serverDev, /YANZHI_API_PORT:\s*String\(DEV_API_PORT\)/, 'dev:server 必须下发 dev 端口');
    assert.match(serverDev, /inst\.resolveServerDataDir\(appData,\s*true\)/, 'dev:server 必须指向正式库');

    const desktopDevServer = strip(read('apps/desktop/scripts/dev-server.cjs'));
    assert.match(desktopDevServer, /inst\.resolveServerDataDir\(appData,\s*true\)/, 'desktop:web 后端必须指向正式库');
    assert.match(desktopDevServer, /PORT:\s*String\(apiPort\)/, 'desktop:web 后端必须监听 dev 端口');

    const pkg = JSON.parse(read('apps/desktop/package.json'));
    assert.match(pkg.scripts['electron:dev'], /bin\/dev\.mjs desktop/, 'electron:dev 必须走统一 dev 编排器');
  });

  test('main.cjs 的 userData / 端口 / CSP 一律走 instance.cjs，不硬编码 3001 逻辑', () => {
    const src = strip(read('apps/desktop/main.cjs'));
    assert.match(src, /require\('\.\/instance\.cjs'\)/, 'main.cjs 必须引用实例配置');
    assert.match(src, /const API_PORT\s*=\s*inst\.resolveApiPort\(/, '端口必须由 instance.cjs 解析');
    // 逻辑代码里不应再出现裸的 127.0.0.1:3001（注释里解释背景是允许的，故上面已剥注释）
    assert.ok(!/127\.0\.0\.1:3001/.test(src), 'main.cjs 逻辑里不得再硬编码 127.0.0.1:3001');
  });

  test('preload.cjs 通过 additionalArguments 读取端口并暴露给渲染层', () => {
    const src = strip(read('apps/desktop/preload.cjs'));
    assert.match(src, /--yz-api-port=/, 'preload 必须解析主进程下发的 --yz-api-port');
    assert.match(src, /apiPort:\s*API_PORT/, '必须把 apiPort 暴露到 electronAPI');
    assert.match(src, /apiBase:/, '必须暴露 apiBase（含 /api 前缀）');
  });

  test('main.cjs 通过 additionalArguments 下发端口（与 preload 的对端）', () => {
    const src = strip(read('apps/desktop/main.cjs'));
    assert.match(src, /const RENDER_EXTRA_ARGS\s*=\s*\['--yz-api-port='\s*\+\s*API_PORT/, 'RENDER_EXTRA_ARGS 必须包含 --yz-api-port');
    assert.match(src, /additionalArguments:\s*RENDER_EXTRA_ARGS/, 'main 必须通过 additionalArguments 下发 RENDER_EXTRA_ARGS');
  });

  test('main.cjs 校验后端 buildId，且旧后端清理逻辑有明确守门', () => {
    const src = strip(read('apps/desktop/main.cjs'));
    assert.match(src, /const APP_BUILD_ID\s*=/, 'main.cjs 必须计算安装包构建 ID');
    assert.match(src, /inst\.isCompatibleServerHealth\(existing, APP_BUILD_ID\)/, '复用前必须校验后端构建 ID');
    assert.match(src, /stopIncompatibleServer\(\)/, '不兼容后端必须停止或明确失败');
    assert.match(src, /looksLikeYanzhiServerProcess/, '清理端口前必须确认进程属于言智');
    assert.match(src, /\.\.\.serverIdentityEnv\(\)/, '启动后端时必须下发 buildId');
  });

  test('后端健康接口回传 app/buildId，供主进程拒绝旧后端', () => {
    const src = strip(read('apps/server/src/index.ts'));
    assert.match(src, /app:\s*'yan-zhi-server'/);
    assert.match(src, /buildId:\s*process\.env\.YZ_APP_BUILD_ID/);
  });

  test('dev-desktop.bat 的清理逻辑显式排除安装版进程名', () => {
    const src = read('bin/dev-desktop.bat');
    // 该 bat 自己有一段 PowerShell 清理（不走 dev.mjs）→ 必须同样排除 yan-zhi/言智
    assert.match(src, /Name -notmatch 'yan-zhi|言智'/, 'bat 清理必须显式排除 yan-zhi / 言智 进程名');
    assert.ok(
      !/CommandLine -match 'yan-zhi\|/.test(src),
      'bat 不得再以「命令行含 yan-zhi」作为唯一杀进程依据（会连安装版一起杀）'
    );
  });
});

describe('静态守门：前端不得再硬编码本机后端端口', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const strip = (s) =>
    // ★ 块注释必须以空白/行首开头才剥离：模板里的 glob 字面量（如 accept="image/*"）会把
    //   12KB 模板连到下一个 */ 全吃掉，LOCAL_API_BASE 断言因此误红（2026-10-25 修复）。
    s.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1').replace(/^[ \t]*\/\/.*$/gm, '');

  const FRONTEND_FILES = [
    'packages/ui/src/api/client.ts',
    'packages/core/src/tool/builtin/web-search.ts',
    'apps/desktop/src/main.ts',
    'apps/desktop/src/platform.ts',
    'apps/mobile/src/platform.ts',
  ];

  test('五个前端文件都不再出现 127.0.0.1:3001 字面量', () => {
    for (const rel of FRONTEND_FILES) {
      const src = strip(read(rel));
      assert.ok(
        !/127\.0\.0\.1:3001/.test(src),
        `${rel} 仍硬编码 127.0.0.1:3001 —— 开发实例会请求到安装版后端（数据串台）`
      );
    }
  });

  test('前端端口解析统一走 @yan-zhi/shared（单一出口，避免各写一套漂移）', () => {
    const client = read('packages/ui/src/api/client.ts');
    assert.match(client, /resolveLocalApiPort|localApiBase/, 'client.ts 应走 shared 的端口解析');
    const shared = read('packages/shared/src/utils/index.ts');
    assert.match(shared, /resolveLocalApiPort/, 'shared 必须导出 resolveLocalApiPort');
    assert.match(shared, /localApiBase/, 'shared 必须导出 localApiBase');
  });

  test('两个 vite.config 的 /api 代理目标都随实例端口，不写死 3001', () => {
    for (const rel of ['apps/desktop/vite.config.ts', 'apps/web/vite.config.ts']) {
      const src = strip(read(rel));
      assert.match(src, /YANZHI_API_PORT/, `${rel} 的 proxy target 应读 YANZHI_API_PORT`);
      assert.ok(!/target:\s*'http:\/\/localhost:3001'/.test(src), `${rel} 不得写死 proxy target=3001`);
    }
  });

  test('三个视图的回调地址用 LOCAL_API_BASE 推导，不写死 3001', () => {
    for (const rel of ['packages/ui/src/views/ChatHub.vue', 'packages/ui/src/views/Connections.vue', 'packages/ui/src/views/Peers.vue']) {
      const src = strip(read(rel));
      assert.ok(!/127\.0\.0\.1:3001/.test(src), `${rel} 仍写死 3001`);
      assert.match(src, /LOCAL_API_BASE/, `${rel} 应用 LOCAL_API_BASE 推导回调基址`);
    }
  });
});

describe('shared/local-server.ts 的解析规则（与 instance.cjs 口径一致）', () => {
  // shared 是 TS，这里只做静态断言（运行期由前端构建保证）
  const src = fs.readFileSync(path.join(ROOT, 'packages/shared/src/utils/local-server.ts'), 'utf8');
  const strip = (s) =>
    // ★ 块注释必须以空白/行首开头才剥离：模板里的 glob 字面量（如 accept="image/*"）会把
    //   12KB 模板连到下一个 */ 全吃掉，LOCAL_API_BASE 断言因此误红（2026-10-25 修复）。
    s.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1').replace(/^[ \t]*\/\/.*$/gm, '');
  const code = strip(src);

  test('★ 端口常量与 instance.cjs 一致（正式 3001 / dev 3002）', () => {
    assert.match(code, /DEFAULT_API_PORT\s*=\s*3001/);
    assert.match(code, /DEV_API_PORT\s*=\s*3002/);
    assert.strictEqual(inst.DEFAULT_API_PORT, 3001);
    assert.strictEqual(inst.DEV_API_PORT, 3002);
  });

  test('优先级：electronAPI.apiPort → env → 默认', () => {
    const iBridge = code.indexOf('electronAPI');
    const iEnv = code.indexOf('YANZHI_API_PORT');
    const iDefault = code.indexOf('return DEFAULT_API_PORT');
    assert.ok(iBridge >= 0 && iEnv >= 0 && iDefault >= 0, '三处取值都应存在');
    assert.ok(iBridge < iEnv && iEnv < iDefault, '取值顺序必须是 bridge → env → 默认（保证主进程下发的权威值优先）');
  });

  test('端口合法性校验存在（非法值不参与）', () => {
    assert.match(code, /65535/, '应有端口上界校验');
    assert.match(code, /Number\.isInteger/, '应校验整数');
  });
});
// ══════════════════════════════════════════════════════════════════════════
// 端口冲突防护（正式 3001 / dev 3002，错端口后的兜底）
//
// 正式版若被手工配置到 dev 的 3002，dev 后端 listen 会命中 EADDRINUSE。故障链：
//     app.listen 无 error 处理 → `Unhandled 'error' event` → **进程崩溃**
//     → 前端 SSE 全断 → 启动时 reapRunningTasks 把 running 任务标 interrupted
//     → 用户看到「任务执行不下去」。
//   两处必须同时成立，缺一不可：
//     ① server 侧：listen 必须有 EADDRINUSE 处理（明确报错 + exit，不崩得莫名其妙）
//     ② dev 编排：guardProductionPort 的返回值必须**真的生效**（被占则中止启动）
// ══════════════════════════════════════════════════════════════════════════
describe('端口冲突防护（端口必须错开，异常占用仍不得静默继续）', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const strip = (s) =>
    // ★ 块注释必须以空白/行首开头才剥离：模板里的 glob 字面量（如 accept="image/*"）会把
    //   12KB 模板连到下一个 */ 全吃掉，LOCAL_API_BASE 断言因此误红（2026-10-25 修复）。
    s.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1').replace(/^[ \t]*\/\/.*$/gm, '');

  test('★ server 的 app.listen 必须处理 EADDRINUSE（否则 Unhandled error 崩进程）', () => {
    const src = strip(read('apps/server/src/index.ts'));
    // 必须把 listen 的返回值接住并挂 error 监听
    assert.match(src, /(const|let)\s+\w*(httpServer|server)\w*\s*=\s*app\.listen\(/,
      '★ app.listen 的返回值必须接住（否则无法挂 error 监听）');
    assert.match(src, /\.on\(\s*['"]error['"]/, '★ 必须监听 listen 的 error 事件');
    assert.match(src, /EADDRINUSE/, '★ 必须显式识别 EADDRINUSE 并给可行动提示');
  });

  test('★ bin/dev.mjs 必须让 guardProductionPort 的返回值生效（被占则中止）', () => {
    const src = strip(read('bin/dev.mjs'));
    // 必须把返回值接住
    assert.match(src, /const\s+\w+\s*=\s*await\s+guardProductionPort\(/,
      '★ guardProductionPort 的返回值必须被接住（旧实现直接忽略 → 明知端口被占仍继续启动）');
    // 且必须据此中止
    assert.match(src, /if\s*\(\s*!\s*\w+\s*\)\s*\{[\s\S]{0,400}?process\.exit\(/,
      '★ 端口被正式版占用时必须中止启动（不能继续跑到 EADDRINUSE）');
  });
});
