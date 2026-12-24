# 言智移动端（Android / iOS）

基于 Capacitor 8 + Vue 3 的移动端壳工程。前端 UI 完全复用 `@yan-zhi/ui`，
后端通过 `@capawesome/capacitor-nodejs` 插件把 `apps/server` 的编译产物内嵌进 App，
监听 `127.0.0.1:3001` 供 WebView 调用。

## 目录结构

```
apps/mobile/
├── src/
│   ├── main.ts          入口：装载 @yan-zhi/ui 的 App + router
│   └── platform.ts      Capacitor 平台适配器（SQLite / Filesystem / Preferences）
├── nodejs/              内嵌 Node.js 工程（构建产物在 nodejs/dist/）
│   ├── package.json     运行时依赖（better-sqlite3 / express / ws ...）
│   ├── index.js         启动入口（由 build-mobile-server.cjs 生成，勿手改）
│   └── dist/            server + core + shared 的 tsc 编译产物
├── scripts/
│   ├── build-mobile-server.cjs   搬运 server 编译产物 → nodejs/dist + dist/nodejs
│   └── copy-apk.cjs              把 APK 拷到仓库根 dist-release/android/<版本>/
├── android/             Android 原生工程（含 gradle wrapper）
├── capacitor.config.ts  Capacitor 配置（含 Capawesome NodeJS 插件）
└── dist/                vite build 产物（cap sync 源 → assets/public/）
```

## 前置条件

| 依赖 | 版本要求 | 本机位置 |
|---|---|---|
| Node.js | **22+**（pnpm 工具链） | 22.22.2 |
| JDK | **21**（Capacitor 8 插件模块硬性要求，compileSdk=36+AGP 8.13.0 需要 JDK 17+，Capawesome 插件 Java 源/目标都是 21） | `C:\APP\Java\jdk-21.0.12.1+1` |
| Android SDK | **compileSdk 36 / build-tools 36** | `C:\Android\Sdk` |
| Android Gradle Plugin | 8.13.0 | 由 gradle wrapper 拉取 |
| Gradle | 8.14.3 | 由 gradle wrapper 拉取 |

环境变量：

```bash
export ANDROID_HOME=C:\\Android\\Sdk
```

> **JDK 21 是硬要求**：Capacitor 8 的 `@capacitor/filesystem`/`preferences`/`sqlite` 与 `@capawesome/capacitor-nodejs` 插件模块都把 `compileOptions` 设到 `VERSION_21`。如果只装 JDK 17，Gradle 会报 "Cannot find a Java installation matching: {languageVersion=21}" 而失败。
>
> 旧值 `C:\APP\Java\jdk-17.0.11` 仍可作为 `org.gradle.java.installations.paths` 里的 fallback（toolchain 自动探测时使用），但不能作为主 JDK。详见 `android/gradle.properties`。

## 构建

```bash
# 正式构建（vite build → 后端产物 → cap sync → assembleRelease → 校验/拷 APK）
pnpm --filter @yan-zhi/mobile build:android
```

模拟器调试包必须显式使用：

```bash
pnpm --filter @yan-zhi/mobile build:android:dev
```

正式发行使用 `pnpm package:android`，产物为两个单 ABI APK：

```text
dist-release/android/<版本>/yan-zhi-<版本>-arm64-v8a.apk
dist-release/android/<版本>/yan-zhi-<版本>-armeabi-v7a.apk
```

正式构建使用固定 keystore、`assembleRelease` 和非 debuggable APK。
签名、家庭电脑迁移、APP备案和 AI 备案的完整步骤见仓库根目录
`docs/安卓正式签名与上架备案操作手册.md`。

唯一发行配置是仓库根目录的 `build/mobile.catalog.json`。手机端固定七个模式
（办公、测试、智造设计、小说、学习、视觉学习、求职），保留离线 TTS、皮肤库和远程控制控制端；
不包含店铺/运维/安全、桌宠、Git、CICD、Java 套件、电脑操控、浏览器自动化/扩展、
安卓远控和第三方插件安装。移动 Web 与内嵌后端都按同一 profile 物理裁剪。

2026-11-26 本机实测：arm64 `202.0 MB`，armeabi-v7a `190.3 MB`。

## 内嵌后端如何工作

1. `apps/server` 用 `tsc` 编译，`rootDir=../..`，因此 `apps/server/dist/` 下同时包含：
   - `apps/server/src/` —— server 自身
   - `packages/core/src/` —— `@yan-zhi/core`
   - `packages/shared/src/` —— `@yan-zhi/shared`
2. `build-mobile-server.cjs` 把这三块搬到 `nodejs/dist/`，并为两个 workspace 包
   在 `nodejs/dist/node_modules/@yan-zhi/{core,shared}` 生成 stub，使 ESM 的
   `import '@yan-zhi/core'` 能解析。
3. 整个 `nodejs/` 同步到 `dist/nodejs/` —— Capacitor 的 `webDir` 是 `dist`，
   Capawesome 插件按 `nodeDir: 'nodejs'` 从 `dist/nodejs/index.js` 启动 Node 运行时。
4. 后端监听 `127.0.0.1:3001`，前端 WebView 通过该地址访问 API。

## 系统分享收件箱（Android）

- 支持 Android `ACTION_SEND` / `ACTION_SEND_MULTIPLE` / `ACTION_PROCESS_TEXT`，其他 App 可把文字、链接、选中文本和图片分享到言智。
- 内容只进入聊天输入草稿，不自动发送；已有草稿保留，新分享内容排在前面。
- 原生侧只接受 `text/*` 和常见图片类型；单张图片最多 6MB，一次最多 3 张，超限或不支持的内容丢弃并提示数量。
- 原生不改写文件、不访问网络、不记录正文；图片只在内存中转为 data URL，交给现有聊天上传链路。
- `android/` 是生成目录，原生真相源在 `native/android-share/`；`scripts/apply-native-share.cjs` 负责幂等恢复 Manifest、插件源码与 `MainActivity` 注册。

## 手机操作（Android 无障碍）

- 设置页提供“手机操作”独立入口：打开系统无障碍设置、查看连接状态、急停和仅由用户执行的恢复。
- 模型可用工具：`phone_status / phone_observe / phone_tap / phone_type / phone_scroll / phone_back / phone_home / phone_open_app / phone_list_apps / phone_stop`。
- 原生只观察当前活动窗口；系统权限页、安装器、设置页、文件选择器、系统 UI 和言智自身页面一律阻断。
- 密码框以及登录、验证码、支付、转账、下单、授权等敏感目标在 Android 原生层拒绝，不能靠提示词绕过。
- 急停写入本机偏好，模型只能停止，不能自行恢复；只有用户在设置页确认后才能恢复。
- 无线调试支持 mDNS 发现、Android 11+ 配对码配对、TLS 1.3 通道绑定、SPAKE2、AES-GCM PeerInfo 交换和 TLS 公钥固定；配对码不落盘。
- 配对后用固定 `shell:id -u` 验证 UID，确认通过后才允许上传并启动后台屏 Helper。后台虚拟屏由 shell 进程持有，可在独立 Display 启动 App。
- 后台屏操作使用单独工具名 `phone_background_*`；观察与 ref 动作继续复用无障碍敏感页面拦截，坐标点击通过 `input -d` 固定命令执行。模型拿不到任意 Shell。
- `android/` 重建后由 `scripts/apply-native-phone-use.cjs` 恢复 Java、XML 资源和 Manifest 接线。

相关配置见 `capacitor.config.ts`：

```ts
plugins: {
  Nodejs: { nodeDir: 'nodejs', startMode: 'auto' },
}
```

## 已知限制

- **better-sqlite3 / sqlite-vec ABI**：这两个是原生模块，按宿主 Node 的 ABI 编译。
  Capawesome 插件自带 Node 运行时（v18.20.4，与宿主 Node 22 不同），直接跑会因 ABI 不匹配而加载失败。
  移动端需提供匹配该运行时的预编译包，或改用纯 JS 的 SQLite 实现。
  `apps/server/src/db.ts` 对 sqlite-vec 已有降级逻辑（向量检索 → 关键词检索）。
- **iOS**：`ios/` 目录尚未生成。需要 macOS + Xcode 26 才能构建（Capawesome 当前只支持 SPM，不支持 CocoaPods）。
- **移动端不支持 MCP stdio**：仅支持远程 SSE/HTTP（见 `platform.ts` 注释）。
- **Capawesome Node 限制**：单进程（不支持 child_process）、iOS 无 JIT、Android 每个 ABI 多 50MB Node 运行时、native addon 需 prebuild。详见 [Capawesome 文档](https://github.com/capawesome-team/capacitor-nodejs)。

## 排障

### 0. 装机/传包注意事项（2026-11-16 闪退实锤复盘）

**症状**：APK 装到手机启动即闪退，logcat crash 缓冲报
`UnsatisfiedLinkError: dlopen failed: library "libnode.so" not found`
（Capacitor 注册 Nodejs 插件时崩，走不到 WebView）。**不是后端问题**——
是装的 APK 里根本没打进 nodejs-mobile 原生库。

**根因**：手机上装的不是本仓库构建链的产物。微信群里流转的旧版残缺包
精简包（`app-debug.apk.1`，微信自动改名）来自旧目录/旧 checkout 的构建，
缺 `libnode.so`；本仓库正式产物按 ABI 分包，每个包必须含本架构全套原生库。

**规则（防复发）**：
- 装机**只认本仓库** `pnpm package:android` 产出的两个单 ABI 正式包
  （`dist-release/android/<版本>/yan-zhi-<版本>-<abi>.apk`）。
- `build:android` 已切换为正式 `assembleRelease` 链；开发调试必须显式使用
  `build:android:dev`。正式分发统一使用 `build/mobile.catalog.json` 驱动的
  `package:android` 链路。
  ★ `copy-apk.cjs` 已加**闪退包硬闸**：拷贝前检查 APK 内必须含
  `libnode.so`、`libcapacitor-nodejs.so`、当前 ABI 的 `libc++_shared.so`、
  Sherpa/ONNX 与 SQLCipher
  和内嵌后端入口，缺了构建直接失败（exit 3）——残缺闪退包**不可能再从本
  构建链流出**；手工拷贝的旧包不受此保护，装机前请自行抽查。
- **微信传 APK 会被改名 `xxx.apk.1` 且可能被压缩/拦截**：接收后必须重命名
  回 `.apk` 才能安装；跨机传包建议走网盘/局域网，不走微信。
- 装机前先卸载旧包（`adb uninstall com.yanzhi.mobile`）或
  `adb install -r`；验证启动用
  `adb shell am start -W -n com.yanzhi.mobile/.MainActivity` + crash 缓冲
  `adb shell logcat -d -b crash`。
- 真机排障三板斧见 `.trae/skills/mobile-design`（后端日志落盘 / CDP 直连 /
  截屏）；TTS 无声先抓 `logcat | grep YZTTS`。

### 1. CMake "object file directory has 243 characters" / "build.ninja still dirty"

**症状**：`ninja: error: manifest 'build.ninja' still dirty after 100 tries`，CMake 警告对象路径超 250 字符上限（Windows 上的 `CMAKE_OBJECT_PATH_MAX`）。

**原因**：Capawesome 插件子项目的 CMake 工作目录深度 = `<项目根>/node_modules/.pnpm/@capawesome+capacitor-nodejs@0.1.1_@capacitor+core@8.5.2/node_modules/@capawesome/capacitor-nodejs/android/.cxx/...`，本机项目根 `C:\Users\Administrator\Desktop\github\yan-zhi-master\` 51 字符 → 总路径 272 > 250。

**解决**：在短路径建 junction，把 Gradle 跑到 junction 下：

```powershell
New-Item -ItemType Junction -Path 'C:\yz' -Target 'C:\Users\Administrator\Desktop\github\yan-zhi-master'
cd C:\yz\apps\mobile\android
.\gradlew.bat assembleDebug
```

CMake 工作目录会自动变成 `C:/yz/node_modules/.pnpm/...`（缩短 45 字符，总路径 ~227，安全）。

> 注意：Gradle daemon 用 `cwd` 解析 projectDir，不会解 junction；AGP 传给 CMake 的 `-S`/`-B` 也是基于 projectDir 字符串，不会重新 canonicalize。本机 node `fs.realpathSync` 会解回真实路径，但 Java/Gradle 内部用的是字符串路径。

### 2. "Cannot find a Java installation matching: {languageVersion=21}"

**症状**：Gradle 启动后立刻报错，找不到 JDK 21。

**原因**：Capacitor 8 插件模块把 `sourceCompatibility` / `targetCompatibility` 设为 `VERSION_21`，Gradle toolchain 找不到 JDK 21。

**解决**：

```powershell
# 1. 装 Temurin JDK 21（清华/Adoptium 镜像）：
Invoke-WebRequest -Uri "https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse" -OutFile jdk21.zip
Expand-Archive jdk21.zip -DestinationPath C:\APP\Java

# 2. 在 android/gradle.properties 配：
org.gradle.java.home=C\:\\APP\\Java\\jdk-21.0.12.1+1
org.gradle.java.installations.paths=C\:\\APP\\Java\\jdk-21.0.12.1+1
```

### 3. zip-cache "拒绝访问"（Windows）

**症状**：第一次跑通后，再跑 `assembleDebug` 卡在 `mergeDebugJavaResource` 的 zip-cache 写文件。

**原因**：Windows 上 Gradle daemon 没回收、文件句柄未释放。

**解决**：

```bash
cd C:\yz\apps\mobile\android
.\gradlew.bat --stop
# 删除 build 目录
Remove-Item -Recurse -Force app\build, build
.\gradlew.bat assembleDebug
```

### 4. better-sqlite3 加载失败（ABI 不匹配）

**症状**：APK 装到手机启动后，后端进程起不来，logcat 报 "invalid ELF header" 或 "NODE_MODULE_VERSION mismatch"。

**原因**：`apps/server` 用本机 Node 22 编译 `better-sqlite3`（`NODE_MODULE_VERSION=127`），Capawesome 插件运行时是 Node 18（`NODE_MODULE_VERSION=108`）。

**解决（短期）**：让 `db.ts` 在检测到 `NODE_MODULE_VERSION !== 108` 时跳过 better-sqlite3，回退到 `sqlite3`（异步）或纯 JS 实现。

**解决（长期）**：用 `node-pre-gyp` 给每个移动 ABI 单独下载 prebuild；或上游 `nodejs-mobile` 升级到 Node 22。

## 已踩坑经验（防复发，来自 issues 台账留档）

- **viewport 必须 `viewport-fit=cover`**：`apps/mobile/index.html` 少了它，样式里
  20+ 处 `env(safe-area-inset-*)` 恒为 0 —— 刘海屏顶栏被状态栏压、底部被手势条盖。
- **移动端样式别只挂 `@media (max-width:767px)`**：元素已由 `v-if="isMobile"` 门控，
  再挂媒体查询是重复门控；Capacitor 横屏（视口常 800px+）会「渲染了但没样式」，
  表现为底部 TabBar / 自绘顶栏整体消失。
- **初始化链新增 `await` 步骤时，必须保证最终走到 `app.mount`**（main.ts 的
  `.finally` 兜底）：任一步 reject 曾导致纯白屏、无任何提示，只能翻 logcat。
- **`mobile_api_base`**：读取在 `packages/ui/src/api/client.ts`，写入入口在
  设置 → 通用 → 后端服务地址（`setMobileApiBase`）；`BASE_URL` 是模块级常量，
  保存后靠 `location.reload()` 一次性生效，新增模块级常量捕获 API_BASE 时注意这点。

## 打包排障：nodejs-mobile 原生库 ninja/CMake 构建失败（路径过长）

**症状**：`assembleDebug` 在 `:capawesome-capacitor-nodejs:buildCMakeDebug[arm64-v8a]`
失败，日志含 `CMake_OBJECT_PATH_MAX`/`has 243 characters...maximum 250` 警告与
`ninja: error: manifest 'build.ninja' still dirty after 100 tries`。

**原因**：插件原生库在 `node_modules/.pnpm/@capawesome+capacitor-nodejs@*/android/.cxx`
下构建，pnpm 的 store 路径过长，native-lib.cpp.o 的完整路径逼近/超过 250 字符上限，
CMake 每轮都重写 build.ninja → ninja 判定 manifest 永远脏。

**解决（本机已采用）**：把插件目录复制到**短真实路径**（如 `C:\yz-libs\capnodejs`，
复制后删掉其中的 `.cxx`），再把 `android/capacitor.settings.gradle` 里
`:capawesome-capacitor-nodejs` 的 `projectDir` 指向该路径（注意：该文件会被
`cap update` 重新生成，每次 capacitor update 后需要重打补丁），然后正常
`assembleDebug`。构建成功实测 2026-09-19。

**附带坑**：`app:mergeDebugAssets` 报 `Duplicate resources`（`xxx.js` 与 `xxx.js.gz`）
—— npm 包自带的 .gz 预压缩文件与插件 gzip 任务撞车。build-mobile-server.cjs 已在
安装依赖后自动剥离 `*.gz`；若手工同步 assets 前遇到，删掉 nodejs/node_modules 下
所有 .gz 再 sync 即可。
