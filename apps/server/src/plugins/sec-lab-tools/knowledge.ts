// 安全知识库：技能参考 / 战例 / 速查（sec-lab P4，2026-10-17）。
//
// ★ 为什么内置在代码里而不是读 `.claude/skills`：打包后的应用里那个目录不一定存在，
//   而"知识库打不开"会让这三条命令形同虚设。内置内容短、可维护，覆盖最高频的判断。
// ★ 这里的 skill **不是**本仓 skill 系统里的技能（那套是可执行的提示词包），
//   而是"给人看的方法论速记" —— 两者不要混（混了以后 `@技能` 会召唤到纯文档）。
import type { ToolOutput } from '../sec-lab-types.js';

export interface KbEntry {
  name: string;
  desc: string;
  tags: string[];
  body: string;
}

export const SEC_SKILLS: KbEntry[] = [
  {
    name: 'recon', desc: '信息收集方法论：先被动后主动，先面后点', tags: ['recon', 'osint'],
    body: `1. 被动优先：WHOIS / CT 日志 / DNS 记录 / 公开检索，不向目标发包。
2. 建立资产清单：主域 → 子域 → IP → 端口 → 服务版本。
3. 只对清单里**已授权**的目标做主动探测。
4. 每一步都留证据（响应头、证书、banner），报告要能复现。
5. 发现新资产先确认归属，再决定是否纳入范围 —— 影子资产最容易越界。`,
  },
  {
    name: 'web-pentest', desc: 'Web 应用渗透检查表：从面到点', tags: ['web', 'checklist'],
    body: `入口面：爬虫 / JS 接口 / 目录爆破 / 参数枚举。
配置面：安全响应头 / CORS / Cookie 属性 / 目录遍历 / 调试端点。
认证面：登录表单 / JWT / 会话固定 / 默认口令 / 找回流程。
注入面：SQLi / XSS / SSRF / 模板注入 / 命令注入 / 反序列化。
业务面：越权（水平/垂直）/ 支付金额篡改 / 并发竞态。
测试模式的一键渗透验证会自动覆盖：查询参数 SQLi、反射型 XSS、JWT alg=none / payload 篡改 / 弱 HMAC 密钥、CORS 任意 Origin 携带凭据、常见开放重定向。
只读暴露模板另覆盖 .git / .env / SVN / SQL 备份 / 备份包 / Source Map / OpenAPI / 应用配置等 14 类。
★ 每类先做**最小影响验证**；写操作、存储型/DOM XSS、JSON 体注入、SSRF、爆破与利用链必须单独授权。`,
  },
  {
    name: 'active-web-validation', desc: '测试模式一键渗透验证：自动路径、证据与边界',
    tags: ['qa', 'pentest', 'sqli', 'xss', 'jwt', 'cors'],
    body: `入口：测试模式 → 安全与渗透 → 渗透验证 → 填 URL → 点击“一键渗透验证” → 只确认一次授权。
联动：测试模式自动申请一次性授权（10 分钟、仅本次目标、只能使用一次），只为当前扫描临时具备 intrusive + lab 能力和交战能力；不改长期配置，不需跳转安全模式。
自动项：
1. SQL 注入：查询参数单引号错误特征 + 真假条件响应差分。
2. 反射型 XSS：唯一标记是否被原样、未编码地写回响应。
3. JWT：alg=none、payload 篡改复用原签名、常见弱 HMAC 密钥离线命中并在线复验；Cookie/Authorization 中的令牌会原位替换，避免误报。
4. CORS：任意 Origin 被回显且 Allow-Credentials=true。
5. 开放重定向：url/next/return 等参数被重定向到外部测试域名。
6. 常见暴露：14 类只读 POC 模板先自动跑。
判定：只认请求与响应证据。主动验证由确定性执行器判定，AI 只解释和安排修复；AI 自行调用主动扫描仍需逐条审批。
边界：写接口不自动发写请求；SSRF、爆破、存储型/DOM XSS 与业务逻辑利用继续单独验证。`,
  },
  {
    name: 'vuln-verify', desc: '漏洞验证与误报控制', tags: ['verify', 'quality'],
    body: `1. 先复现，再定级：没有证据的发现项只能算"可疑"。
2. 误报来源：自定义 404、WAF 拦截页、CDN 缓存、动态内容。
3. 控制变量：同一参数、同一请求、只改注入字符，对比响应。
4. 无回显漏洞用带外（OAST）确认，别用"看起来像"下结论。
5. 定级按**可利用性 × 影响**，不是按扫描器标签。`,
  },
  {
    name: 'intranet', desc: '内网评估要点（授权范围内）', tags: ['intranet'],
    body: `· 先做存活与端口测绘，再谈漏洞。
· 常见高风险：SMB 未签名 / 匿名共享、RDP 暴露、Netlogon、默认口令、未打补丁的中间件。
· 横向移动属利用行为，需要**额外书面授权**；本工具只做发现与验证。
· 凭据只验证"是否可用"，不采集、不落盘、不复用。`,
  },
  {
    name: 'cloud', desc: '云与容器配置检查', tags: ['cloud', 'container'],
    body: `· 对象存储：匿名读写、目录列举、预签名 URL 过期时间。
· 元数据服务：169.254.169.254 是否可从业务侧访问（SSRF 的高价值目标）。
· 容器：特权模式、挂载 docker.sock、latest 标签、以 root 运行。
· K8s：匿名 API、Dashboard 暴露、RBAC 过宽。
★ 云 API 的越权测试需要明确的服务范围与账号授权。`,
  },
  {
    name: 'mobile', desc: 'Android 应用测试要点', tags: ['mobile', 'android'],
    body: `· 传输：明文 HTTP、证书校验缺失、自定义 TrustManager。
· 存储：SharedPreferences / 数据库明文存 token、日志泄露。
· 组件：导出 Activity/Service/Receiver、ContentProvider 越权。
· 逆向：加固识别、硬编码密钥、签名校验是否可绕过。
· 本工具只提供靶场模拟器启动；真机测试需自行准备授权环境。`,
  },
  {
    name: 'crypto', desc: '编解码与 JWT 速记', tags: ['crypto'],
    body: `· 看到 = 结尾先试 base64；看到一串大写字母数字试 base32；比特币风格试 base58。
· JWT：header/payload 是 base64url，**不加密**；alg=none 一律视为严重缺陷。
· 哈希只能识别类型，不能"解密"；碰撞与彩虹表需要外部工具。
· 不要凭字面猜编码：用 /decode 逐个试，比人眼可靠。`,
  },
  {
    name: 'reporting', desc: '安全评估报告写法', tags: ['report'],
    body: `结论先行：最严重的问题与总体暴露面放第一屏。
每条发现：标题 / 级别 / 证据（请求与响应片段）/ 影响 / 修复建议。
移除误报：标 fp 的条目不会进报告（状态机已支持）。
可复现：写清目标、参数、payload，让开发能照着复现。
 不夸大：不确定就写"待确认"，不要为了显得专业而抬级。`,
  },
  {
    name: 'src-hunting', desc: 'SRC 挖洞实战（补天/漏洞盒子）：从选厂到提交流程', tags: ['src', 'butian', 'vulbox'],
    body: `1. 选战场：公益 SRC 门槛低适合起步（KB 积分）；专属/企业 SRC 现金但范围严格——动手前**反复读厂商漏洞收集范围**，越界提交不计收录还可能有法律风险。
2. 定方向：新手高产的三类——信息泄露（未登录读到手机号/邮箱/订单）、越权（改 URL/参数 ID 读到他人数据）、文件上传/下载。逻辑漏洞（越权、验证码复用、支付篡改）占比高、门槛适中。
3. 挖通用型 vs 事件型：框架/中间件/开源 CMS 出问题→通用型（写明 CVE+组件版本+全网通用 PoC）；仅这家自研业务独有→事件型（侧重业务危害）。换站能复现=通用，换站没有=事件。
4. 提交流程：定位（URL+参数+触发条件）→ 危害自评（附依据）→ 完整复现（含请求/响应包）→ 修复建议（到代码层）→ 附件。
5. 红线避坑：不批量提交同类、不附可直接利用 EXP（PoC 点到为止）、截图手机号/身份证/订单号打码、拿到权限立即停止（不拖库/不写马/不横向）、配合复测及时回复。
6. 一句话：**测绘找面、授权定界、最小影响、合规提交**。`,
  },
  {
    name: 'mapping-syntax', desc: '网络空间测绘语法（FOFA/鹰图/ZoomEye/Shodan）', tags: ['mapping', 'recon', 'fofa', 'hunter'],
    body: `共同思路：先测绘→再收敛→后验证。测绘引擎索引的是公开可检索的资产指纹，用**已授权**的域名/IP 起步扩展，命中结果只是线索。
· FOFA：domain="x.com" / cert="x" / icon_hash="..." / title="后台" / body="..." / header="..."，逻辑 && || !=（涉及或运算一定加括号）。
· 鹰图 Hunter：domain.suffix="x.com" / icp.name="单位名" / app.vendor="PHP" / ip.port="6379" / web.title="后台"，按积分扣减、请求间隔 ≥1s。
· ZoomEye：site:x.com / app:"..." / port:"22" / country:"CN"，免费版有每小时上限。
· Shodan：hostname:x.com / ip:1.2.3.4 / port:6379 / os:"Linux"，API 需付费。
关键坑：① 各引擎语法不通用，别把 FOFA 语法丢给 Shodan；② 索引有滞后（新资产数天~数周入库），重要资产以主动扫描为准；③ 证书/同 IP 会关联到**别人的资产**（CDN、共享主机），归属没验证一律标"禁扫"。`,
  },
  {
    name: 'report-cn', desc: '中文漏洞库与 SRC 报告规范（CNVD/CVE 差异）', tags: ['report', 'cnvd', 'src'],
    body: `编号体系：CVE（国际通用）｜CNVD（国家信息安全漏洞共享平台，事件型/通用型都收）｜CNNVD（国家漏洞库）。同一漏洞常一号多挂，报告里尽量把 CVE 与 CNVD 编号都列出。
定级口径：CNVD 用 超危/高危/中危/低危（对齐 CVSS 区间），SRC 平台按业务危害单独定级——通用组件按全网危害统一定，事件型按这家资产重要性+数据规模定。别拿 CVSS 直接当 SRC 报价。
中文报告结构（补天/CNVD 通用）：漏洞标题（系统+类型）→ 漏洞类型 → 危害等级自评 → 影响版本（精确到小版本）→ 复现步骤 → PoC → 影响分析 → 修复建议 → 附件清单（截图/抓包/报告）。
PoC 规范：允许原理性验证代码，禁止完整自动化攻击工具；必须注明"仅用于授权测试"。
脱敏：真实 IP/手机号/身份证/订单号/密钥在提交前一律打码（src_draft 已内置脱敏）。`,
  },
];

export const WARSTORIES: KbEntry[] = [
  {
    name: 'php-deserialization', desc: 'PHP 反序列化：从魔术方法到危险 sink', tags: ['php', 'deserialize'],
    body: `现象：接口接收 base64 字符串，解码后进入 unserialize()。
关键点：pop 链通常由 __destruct / __wakeup 触发，最终落到 file_put_contents / system。
排查顺序：找 unserialize 调用点 → 找可控类 → 找魔术方法里的危险操作。
验证：先在本地同版本 PHP 复现对象链，再对目标做**只读**验证（如读取一个可控路径）。
教训：只看"有没有 unserialize"不够，要看**类是不是可控**。`,
  },
  {
    name: 'jwt-none', desc: 'JWT alg=none：最容易漏的签名缺陷', tags: ['jwt', 'auth'],
    body: `现象：把 header 改成 {"alg":"none"}、去掉签名段，服务端仍然接受。
根因：服务端信任 token 自称的算法，而不是白名单校验。
验证：只需改 header 与 payload，不需要任何密钥。
修复：服务端固定期望算法；拒绝 alg=none；校验签名后再读 payload。
教训：JWT 的"签名"只有在服务端**强制校验算法**时才成立。`,
  },
  {
    name: 'jwt-forgery-chain', desc: 'JWT 伪造验证：不只看 alg=none', tags: ['jwt', 'auth', 'verify'],
    body: `完整验证分三层：
1. 算法绕过：把 header 改为 alg=none，接口若仍返回 2xx，说明无签名令牌被接受。
2. 签名未校验：保留原 header 与原签名，只改 payload 增加探测 claim；原令牌可访问、匿名被拒、篡改后仍可访问，即可确认服务端没验签。
3. 弱密钥：对 HS256/384/512 用内置常见密钥字典离线比签名，命中后再用该密钥重新签名并在线验证；结果不展示密钥原文。
误报控制：必须同时满足“原令牌 2xx + 匿名 401/403”，否则不能归因于 JWT 缺陷；JWT 放 Cookie 时替换原 Cookie 值，不额外叠 Authorization。
修复：固定算法白名单、拒绝 alg=none、轮换弱密钥、校验 iss/aud/exp，并把旧令牌全部失效。`,
  },
  {
    name: 'sqli-boolean-diff', desc: 'SQL 注入：错误回显与布尔差分怎么确认', tags: ['sqli', 'verify', 'web'],
    body: `最小验证两步：
1. 错误特征：给单个查询参数加单引号，只改一个字符；响应出现数据库语法错误特征时记为疑似，需再看状态码和页面基线。
2. 布尔差分：对同一参数分别发送真条件与假条件，只比较响应语义/长度差异，并排除动态 token、时间戳、广告位造成的噪声。
约束：只发 GET 查询参数探测，不写数据、不堆叠语句、不调用 sleep/时间盲注。
修复：参数化查询/预编译，统一错误页，限制数据库账号权限；源码扫描命中 SQL 字符串拼接时，要确认参数是否用户可控。`,
  },
  {
    name: 'git-exposure', desc: '.git 目录暴露：一次拿到全部源码', tags: ['exposure', 'git'],
    body: `现象：/.git/config 可访问，随后可拉取 objects 还原源码与历史。
验证：GET /.git/config 看是否含 [core]；再试 /.git/HEAD。
影响：源码泄露 → 硬编码密钥、内部接口、历史提交里的口令全部暴露。
 修复：Web 服务器拒绝 /.git/*；部署产物不带 .git；泄露后**轮换全部密钥**。
 教训：暴露的不只是代码，还有"曾经写进代码的东西"。`,
  },
  {
    name: 'idor-sweep', desc: '越权遍历：改一个 ID 读到别人的数据', tags: ['src', 'idor', 'logic'],
    body: `现象：订单/资料查询接口只按传入的 id 取数，没校验"这条数据属不属于当前登录用户"。
排查：注册两个测试账号 A、B，抓 A 的请求，把订单/用户 ID 换成 B 的，看是否照常返回。
验证（最小影响）：证明能读到**一条**他人数据即可，绝不遍历全库、不导出、不改写。
危害定级：越权是典型**事件型**漏洞——按这家业务的数据敏感度定级（涉及资金/身份信息的更高），不要照搬 CVSS。
修复：服务端以"当前会话身份 + 资源归属"双重校验，ID 用不可猜的 UUID 只是减轻不是根治。
教训：越权不需要任何高危组件，一个忘写的权限判断就是一个高危洞。`,
  },
  {
    name: 'config-leak-source', desc: '配置泄露顺出整站源码', tags: ['exposure', 'recon', 'src'],
    body: `现象：/actuator/env、/.env、/phpinfo.php、备份包（www.zip/backup.tar.gz）在公网可直接访问。
利用路径：配置里常有数据库连接串、内部接口地址、第三方密钥、调试开关 → 拼出后续攻击面。
测绘联动：拿到某个通用 CMS/框架的配置特征后，用测绘引擎（fscan/asset_expand）按 body/icon_hash/app 语法找**同源的其它部署**（同开发商不同单位常带不同的二开缺陷）。
合规边界：这属于**通用型**信息泄露，写明组件+可复现只读 PoC 提交 SRC；横向摸到别的单位资产时，先验证归属再测，别把别人的资产当自己的扫。
修复：生产关闭调试端点、禁止 .env/备份文件被 Web 直接访问、泄露的口令一律轮换。
教训：一次"读个配置文件"可能等于拿到整站的地图和钥匙。`,
  },
];

export const CHEATSHEETS: KbEntry[] = [
  {
    name: 'nmap', desc: 'nmap 常用参数速查', tags: ['nmap', 'scan'],
    body: `-sS          半开 SYN 扫描（需权限）
-sT          全连接扫描（无权限时）
-sV          服务与版本识别
-sC          默认脚本
-p 80,443    指定端口；-p- 全端口
--top-ports 100
-T4          速度模板（别对生产用 T5）
--script safe  只跑安全脚本
-oX out.xml  输出 XML（便于解析）
★ 本工具只接管白名单内的参数组合，脚本类需显式授权。`,
  },
  {
    name: 'curl', desc: 'curl 调试速查', tags: ['curl', 'http'],
    body: `-i            显示响应头
-I            只取头（HEAD）
-v            详细握手与请求
-L            跟随重定向
-H 'X: y'     自定义头
-d 'a=1'      POST 表单
--data-raw    POST 原始体
-A 'ua'       User-Agent
--resolve host:443:IP  指定解析（测 Host 头与 CDN 回源）
★ 带凭据的请求不要贴进工单/聊天。`,
  },
  {
    name: 'jwt', desc: 'JWT 检查步骤', tags: ['jwt'],
    body: `1. /jwt <token> 解析 header/payload；测试模式一键渗透会自动做 alg=none、payload 篡改与弱 HMAC 密钥验证。
2. 看 alg：none → 严重；HS* → 弱密钥可离线验证。
3. 看 exp：缺失或过长都是问题。
4. 看敏感字段：是否把 role/isAdmin 放在 payload 里（可篡改面）。
5. 看 kid/jku：是否可注入路径或外部 URL。
★ /jwt 只做离线解析；完整伪造验证需要目标 URL，并且只在授权的一次性主动验证中发送请求。`,
  },
  {
    name: 'test-mode-pentest', desc: '测试模式一键渗透与主动验证速查', tags: ['qa', 'pentest', 'active'],
    body: `操作：测试模式 → 安全与渗透 → 渗透验证 → 目标 URL → 可选 JWT → 一键渗透验证 → 确认授权。
自动联动：申请一次性目标授权，临时具备 intrusive + lab + 交战能力；只对当前扫描生效，不修改长期安全设置。
自动覆盖：SQLi（查询参数）、反射型 XSS、JWT alg=none/篡改/弱密钥、CORS 凭据暴露、开放重定向，以及 14 类常见暴露模板。
结果：进入统一扫描作业，有阶段进度、严重度、证据、历史对比、基线抑制、复测和报告导出。
限制：不自动探测写接口；SSRF、爆破、存储型/DOM XSS 仍需单独发起。AI 自主调用侵入动作仍进入逐条审批。`,
  },
  {
    name: 'sqlmap', desc: 'sqlmap 参数速查（B 轨，需授权）', tags: ['sqlmap', 'sqli'],
    body: `--batch          非交互
-u "url"         目标
--cookie / --headers
--level 1-5      检测深度
--risk 1-3       风险（3 会用时间盲注等）
--dbs / --tables / --dump
--os-shell       落地（本工具黑名单，禁止）
★ 先用 /sqli 做只读验证；sqlmap 只在明确授权下用，且不要 --os-shell。`,
  },
  {
    name: 'ffuf', desc: 'ffuf 目录/参数爆破速查', tags: ['ffuf', 'dirb'],
    body: `-u https://t/FUZZ -w wordlist.txt
-fc 404          过滤状态码
-fs 1234         过滤响应长度（去自定义 404）
-mc 200,301,403  只留这些状态
-rate 50         限速（别把目标打挂）
 -H 'Host: vhost' 虚拟主机枚举
★ 本工具的 /dirsearch 已内置随机路径基线，先跑它更省事。`,
  },
  {
    name: 'burp-mcp', desc: 'Burp Suite 联动（走内置 MCP 连接器，非 sec-lab 内置）', tags: ['burp', 'mcp', 'proxy'],
    body: `定位：Burp 是交互式抓包/重放工具，接入方式是**复用言智的通用 MCP 连接器**，不在 sec-lab 里再造一套 MCP 管线（避免与 /proxy 和已有 MCP 基础设施重复）。
步骤：
1. 本机装 Burp，并装一个把 Burp 暴露为 MCP server 的扩展（stdio 或远程 HTTP/SSE 皆可，以所用扩展文档为准）。
2. 言智「设置 → MCP 连接器」新增该 server：stdio 填启动命令，或填远程 HTTP/SSE 地址；用面板的 test/connect 验证能 listTools。
3. 把该 MCP server 勾选挂到「安全助手 / Web 验证助手」的工具面，其工具即可被编排（读取历史请求、定位带参污点、按需重放）。
4. 仍受 sec-lab 纪律约束：目标必须在授权范围、破坏性/侵入动作过护栏与人工确认，Burp 侧也开 scope 限制。
与内置能力关系：只读抓包+重放可用 sec-lab 自带 /proxy；需要 Burp 的 Repeater/Intruder/协程类交互工作流时才接 MCP。网络托管版禁用本地 stdio MCP（HOSTED_STDIO_MCP_DISABLED），远程 HTTP/SSE 才可在网络版用。`,
  },
];

function indexOf(list: KbEntry[], q: string): KbEntry[] {
  const k = String(q || '').trim().toLowerCase();
  if (!k) return list;
  return list.filter((e) => e.name.includes(k) || e.desc.toLowerCase().includes(k) || e.tags.some((t) => t.includes(k)));
}

function render(tool: string, list: KbEntry[], label: string, cmd: string): ToolOutput {
  return {
    tool, target: '', risk: 'passive',
    summary: `${label}共 ${list.length} 条：\n` + list.map((e) => `· ${e.name} —— ${e.desc}`).join('\n') +
      `\n\n用 /${cmd} <name> 看正文。`,
    findings: [],
    raw: list.map((e) => ({ name: e.name, desc: e.desc, tags: e.tags })),
  };
}

function detail(tool: string, list: KbEntry[], name: string): ToolOutput {
  const entry = list.find((e) => e.name === name) || indexOf(list, name)[0];
  if (!entry) throw new Error(`没有「${name}」，可用：${list.map((e) => e.name).join(' / ')}`);
  return {
    tool, target: '', risk: 'passive',
    summary: `${entry.name} —— ${entry.desc}\n\n${entry.body}`,
    findings: [],
    raw: entry,
  };
}

/** `/skill list|load <name>` */
export function runSkill(action: string, name: string): ToolOutput {
  const a = String(action || 'list').toLowerCase();
  if (a === 'list') return render('sec_skill', SEC_SKILLS, '安全技能参考', 'skill');
  if (a === 'load' || a === 'show') return detail('sec_skill', SEC_SKILLS, name);
  throw new Error('action 必须是 list / load');
}

/** `/warstory [topic]` */
export function runWarstory(topic: string): ToolOutput {
  const t = String(topic || '').trim();
  if (!t) return render('warstory', WARSTORIES, '战例库', 'warstory');
  const hits = indexOf(WARSTORIES, t);
  return hits.length === 1 ? detail('warstory', WARSTORIES, hits[0].name) : render('warstory', hits, '匹配的战例', 'warstory');
}

/** `/cheatsheet [topic]` */
export function runCheatsheet(topic: string): ToolOutput {
  const t = String(topic || '').trim();
  if (!t) return render('cheatsheet', CHEATSHEETS, '速查表', 'cheatsheet');
  const hits = indexOf(CHEATSHEETS, t);
  return hits.length === 1 ? detail('cheatsheet', CHEATSHEETS, hits[0].name) : render('cheatsheet', hits, '匹配的速查', 'cheatsheet');
}
