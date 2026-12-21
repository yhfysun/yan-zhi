#!/usr/bin/env node
/**
 * 统一管理言智的发版版本号。
 *
 * 用法：
 *   node scripts/release-metadata.cjs check
 *   node scripts/release-metadata.cjs bump patch|minor|major
 *   node scripts/release-metadata.cjs set 0.1.4
 *
 * 发版规则：
 * - 仓库内所有公开包的版本号必须一致；
 * - CHANGELOG.md 必须存在对应版本的日期标题和变更条目；
 * - 服务器发布与桌面更新发布前都会执行同一套校验。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATHS = [
  'package.json',
  'apps/desktop/package.json',
  'apps/server/package.json',
  'apps/mobile/package.json',
  'apps/mobile/nodejs/package.json',
  'apps/web/package.json',
  'packages/ui/package.json',
  'packages/shared/package.json',
  'packages/core/package.json',
];
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function fail(message) {
  throw new Error(`[release-metadata] ${message}`);
}

function readJson(rel) {
  const full = path.join(ROOT, rel);
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (err) {
    fail(`读取 ${rel} 失败: ${err.message}`);
  }
}

function parseSemver(value) {
  const raw = String(value || '').trim().replace(/^v/i, '');
  const match = SEMVER_RE.exec(raw);
  if (!match) fail(`版本号必须是 x.y.z 形式的正式版本: ${value || '(空)'}`);
  return { raw, major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function formatSemver(parts) {
  return `${parts.major}.${parts.minor}.${parts.patch}`;
}

function compareSemver(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] - right[key];
  }
  return 0;
}

function nextVersion(current, bump) {
  const parts = parseSemver(current);
  if (bump === 'major') return formatSemver({ major: parts.major + 1, minor: 0, patch: 0 });
  if (bump === 'minor') return formatSemver({ major: parts.major, minor: parts.minor + 1, patch: 0 });
  if (bump === 'patch') return formatSemver({ major: parts.major, minor: parts.minor, patch: parts.patch + 1 });
  fail(`--bump 只支持 patch / minor / major: ${bump || '(空)'}`);
}

function collectVersions() {
  return MANIFEST_PATHS.map((rel) => {
    const pkg = readJson(rel);
    return { rel, name: String(pkg.name || rel), version: String(pkg.version || '') };
  });
}

function assertSynchronized() {
  const rows = collectVersions();
  for (const row of rows) parseSemver(row.version);
  const expected = rows[0].version;
  const mismatches = rows.filter((row) => row.version !== expected);
  if (mismatches.length) {
    const detail = rows.map((row) => `  - ${row.rel}: ${row.version}`).join('\n');
    fail(`所有包版本号必须一致（基准 ${expected}）:\n${detail}`);
  }
  return expected;
}

function changelogSection(version) {
  const full = path.join(ROOT, 'CHANGELOG.md');
  if (!fs.existsSync(full)) fail('缺少 CHANGELOG.md');
  const text = fs.readFileSync(full, 'utf8');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heading = new RegExp(`^## \\[${escaped}\\] - \\d{4}-\\d{2}-\\d{2}\\s*$`, 'm');
  const match = heading.exec(text);
  if (!match) {
    fail(`CHANGELOG.md 缺少版本标题: ## [${version}] - YYYY-MM-DD`);
  }
  const start = match.index + match[0].length;
  const rest = text.slice(start);
  const nextHeading = rest.search(/^## \[/m);
  const body = nextHeading >= 0 ? rest.slice(0, nextHeading) : rest;
  if (!/^\s*[-*]\s+\S/m.test(body)) {
    fail(`CHANGELOG.md 的 ${version} 版本下必须写明新增、修复或变更条目`);
  }
  return body.trim();
}

function assertReleaseReady({ version = '' } = {}) {
  const actual = assertSynchronized();
  const expected = version ? parseSemver(version).raw : actual;
  if (actual !== expected) {
    fail(`发布版本 ${expected} 与仓库统一版本 ${actual} 不一致，请先执行 pnpm release:bump`);
  }
  changelogSection(actual);
  return actual;
}

function updateManifestVersions(version) {
  for (const rel of MANIFEST_PATHS) {
    const full = path.join(ROOT, rel);
    const raw = fs.readFileSync(full, 'utf8');
    const next = raw.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`);
    if (next === raw && !raw.includes(`"version": "${version}"`)) {
      fail(`${rel} 中未找到可更新的 version 字段`);
    }
    fs.writeFileSync(full, next, 'utf8');
  }
}

function printHelp() {
  console.log(`用法:
  node scripts/release-metadata.cjs check
  node scripts/release-metadata.cjs bump <patch|minor|major>
  node scripts/release-metadata.cjs set <x.y.z>

命令:
  check   校验所有包版本一致，且 CHANGELOG.md 存在对应版本记录
  bump    按语义化版本提升所有包版本号（随后补 CHANGELOG 再执行 check）
  set     直接把所有包版本号设为指定的 x.y.z（必须高于当前版本）`);
}

function main(argv) {
  const command = argv[0] || 'check';
  if (command === '--help' || command === '-h' || command === 'help') {
    printHelp();
    return;
  }
  if (command === 'check') {
    const version = assertReleaseReady();
    console.log(`[release-metadata] ✓ ${version} 版本号、CHANGELOG 与发布记录一致`);
    return;
  }
  if (command === 'bump') {
    const current = parseSemver(readJson('apps/desktop/package.json').version).raw;
    const target = nextVersion(current, argv[1]);
    updateManifestVersions(target);
    console.log(`[release-metadata] ✓ 已把 ${MANIFEST_PATHS.length} 个包从 ${current} 提升到 ${target}`);
    console.log(`[release-metadata] 下一步：在 CHANGELOG.md 添加 ## [${target}] - YYYY-MM-DD 并写明变更，再执行 pnpm release:check`);
    return;
  }
  if (command === 'set') {
    const current = parseSemver(readJson('apps/desktop/package.json').version).raw;
    const target = parseSemver(argv[1]).raw;
    if (compareSemver(target, current) <= 0) {
      fail(`目标版本 ${target} 必须高于当前版本 ${current}；已发布版本禁止回退或复用`);
    }
    updateManifestVersions(target);
    console.log(`[release-metadata] ✓ 已把 ${MANIFEST_PATHS.length} 个包从 ${current} 更新到 ${target}`);
    return;
  }
  fail(`未知命令: ${command}`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  }
}

module.exports = {
  MANIFEST_PATHS,
  assertReleaseReady,
  assertSynchronized,
  changelogSection,
  parseSemver,
};
