#!/usr/bin/env node
/**
 * Compiles the shell-side background display owner into a tiny DEX asset.
 * Source is committed; generated DEX stays inside the ignored Android tree.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(
  ROOT,
  'native',
  'android-phone-use',
  'helper',
  'YzDisplayHelper.java',
);
const OUTPUT = path.join(
  ROOT,
  'android',
  'app',
  'src',
  'main',
  'assets',
  'yz-display-helper.dex',
);

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

function resolveSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    'C:/Android/Sdk',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')
      : '',
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'platforms', 'android-36', 'android.jar')));
}

function latestBuildTools(sdk) {
  const root = path.join(sdk, 'build-tools');
  const versions = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const match = versions.find((version) => fs.existsSync(path.join(root, version, 'd8.bat')))
    || versions.find((version) => fs.existsSync(path.join(root, version, 'd8')));
  if (!match) throw new Error('Android build-tools d8 not found');
  return path.join(root, match, process.platform === 'win32' ? 'd8.bat' : 'd8');
}

function main() {
  const sdk = resolveSdk();
  if (!sdk) throw new Error('Android SDK 36 not found');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-display-helper-'));
  const classes = path.join(work, 'classes');
  const jar = path.join(work, 'helper.jar');
  fs.mkdirSync(classes, { recursive: true });
  try {
    run('javac', [
      '-source', '8',
      '-target', '8',
      '-classpath', path.join(sdk, 'platforms', 'android-36', 'android.jar'),
      '-d', classes,
      SOURCE,
    ], ROOT);
    run('jar', ['cf', jar, '-C', classes, 'com'], ROOT);
    const d8 = latestBuildTools(sdk);
    const d8Args = ['--min-api', '24', '--output', work, jar];
    if (process.platform === 'win32') {
      run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', d8, ...d8Args], ROOT);
    } else {
      run(d8, d8Args, ROOT);
    }
    fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
    fs.copyFileSync(path.join(work, 'classes.dex'), OUTPUT);
    console.log(`[build-display-helper] ${path.relative(ROOT, OUTPUT)} · ${fs.statSync(OUTPUT).size} bytes`);
  } finally {
    const tempRoot = path.resolve(os.tmpdir());
    const resolved = path.resolve(work);
    if (resolved.startsWith(tempRoot + path.sep)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}

main();
