const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs,
  remoteScript,
  serverRemoteScript,
  webRemoteScript,
  promoRemoteScript,
  designRemoteScript,
  shq,
} = require('../deploy-server.cjs');

const opts = {
  host: '203.0.113.10',
  user: 'root',
  port: 22,
  domain: 'example.com',
  remoteDir: '/opt/yan-zhi-server',
  sshKey: '',
  keepReleases: 3,
  setupNginx: true,
};

test('远端脚本包含原子切换、健康检查、回滚与 WebSocket 反代', () => {
  const script = remoteScript(opts, '/tmp/yan-zhi.tar.gz', null);
  assert.match(script, /mv -Tf "\$REMOTE_DIR\/current\.next" "\$REMOTE_DIR\/current"/);
  assert.match(script, /health_ok\(\)/);
  assert.match(script, /新版本健康检查失败，查看日志并回滚/);
  assert.match(script, /proxy_set_header Upgrade \\\$http_upgrade/);
  assert.match(script, /proxy_set_header Connection \\\$connection_upgrade/);
  assert.match(script, /certbot certonly --webroot/);
  assert.match(script, /proxy_read_timeout 3600s/);
  assert.match(script, /User=yanzhi/);
  assert.match(script, /Environment=YZ_EXECUTION_PROFILE=hosted_network/);
  assert.match(script, /UnsetEnvironment=YZ_DESKTOP_LOCAL_EXECUTION/);
  assert.match(script, /NoNewPrivileges=true/);
  assert.match(script, /ProtectSystem=strict/);
  assert.match(script, /CapabilityBoundingSet=/);
  assert.match(script, /ReadWritePaths=.*shared\/data/);
});

test('SMTP 凭据经 base64 传递，不出现在脚本明文里', () => {
  const secret = 'abcd efgh ijkl mnop';
  const script = remoteScript(opts, '/tmp/yan-zhi.tar.gz', {
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    user: 'sender@example.com',
    pass: secret,
    from: '言智 <sender@example.com>',
  });
  assert.equal(script.includes(secret), false);
  assert.match(script, /SMTP_PASS_B64=/);
  assert.match(script, /base64 -d/);
});

test('shell 参数安全转义单引号', () => {
  assert.equal(shq("a'b"), "'a'\\''b'");
});

test('--web-only 使用独立的本机 Web 发布模式', () => {
  const parsed = parseArgs(['--web-only'], opts);
  assert.equal(parsed.webOnly, true);
  assert.equal(parsed.setupNginx, true);
});

test('Web 远端脚本只原子替换 web 并失败回滚，不重启后端', () => {
  const script = webRemoteScript(opts, '/tmp/yan-zhi-web.tar.gz');
  assert.match(script, /mv "\$CURRENT\/web" "\$BACKUP"/);
  assert.match(script, /mv "\$STAGE" "\$CURRENT\/web"/);
  assert.match(script, /trap rollback EXIT/);
  assert.match(script, /curl -fsS --max-time 8 http:\/\/127\.0\.0\.1:3001\/promo\//);
  assert.doesNotMatch(script, /systemctl restart/);
  assert.doesNotMatch(script, /nginx/);
});

test('--promo-only 走静态直传，不构建也不重启后端', () => {
  const parsed = parseArgs(['--promo-only'], opts);
  assert.equal(parsed.promoOnly, true);
  const script = promoRemoteScript(opts, '/tmp/yan-zhi-promo.tar.gz');
  assert.match(script, /mv "\$WEB_PROMO" "\$BACKUP"/);
  assert.match(script, /mv "\$STAGE" "\$WEB_PROMO"/);
  assert.match(script, /trap rollback EXIT/);
  assert.match(script, /curl -fsS --max-time 8 http:\/\/127\.0\.0\.1:3001\/promo\//);
  assert.doesNotMatch(script, /systemctl/);
  assert.doesNotMatch(script, /nginx/);
});

test('--design-only 只发布智造设计独立前端，失败回滚并验证静态资源', () => {
  const parsed = parseArgs(['--design-only'], opts);
  assert.equal(parsed.designOnly, true);
  const script = designRemoteScript(opts, '/tmp/yan-zhi-design.tar.gz');
  assert.match(script, /WEB_DESIGN="\$CURRENT\/web\/design"/);
  assert.match(script, /grep -Fq '\/design\/assets\/'/);
  assert.match(script, /mv "\$STAGE" "\$WEB_DESIGN"/);
  assert.match(script, /mv "\$BACKUP" "\$WEB_DESIGN"/);
  assert.match(script, /trap rollback EXIT/);
  assert.match(script, /http:\/\/127\.0\.0\.1:3001\/design\//);
  assert.match(script, /design-studio\/asset-manifest\.json/);
  assert.doesNotMatch(script, /systemctl/);
  assert.doesNotMatch(script, /nginx/);
});

test('默认后端发布是增量代码包，--full 才带完整运行环境', () => {
  const app = parseArgs([], opts);
  const full = parseArgs(['--full'], opts);
  assert.equal(app.full, false);
  assert.equal(full.full, true);
});

test('后端增量脚本只替换 dist/assets，保留已安装插件并支持回滚', () => {
  const script = serverRemoteScript(opts, '/tmp/yan-zhi-server-app.tar.gz', 'deps-v1');
  // 2027-01-01：rm -rf 统一走 safe_rm_rf（拒绝空路径/受保护路径/发布目录外路径）
  assert.match(script, /safe_rm_rf\(\) \{/);
  assert.match(script, /safe_rm_rf "\$CURRENT\/dist"/);
  assert.match(script, /safe_rm_rf "\$STAGE" "\$BACKUP_DIST" "\$BACKUP_ASSETS"/);
  assert.match(script, /拒绝删除发布目录之外的路径/);
  assert.doesNotMatch(script, /\brm -rf "\$CURRENT/);
  assert.match(script, /mv "\$BACKUP_DIST" "\$CURRENT\/dist"/);
  assert.match(script, /plugins\/installed/);
  assert.match(script, /\.deps-fingerprint/);
  assert.match(script, /systemctl restart yan-zhi-server/);
  assert.match(script, /后端健康检查失败，回滚 dist/);
  assert.match(script, /User=yanzhi/);
  assert.match(script, /ProtectSystem=strict/);
  assert.doesNotMatch(script, /runtime\/node/);
  assert.doesNotMatch(script, /node_modules/);
});
