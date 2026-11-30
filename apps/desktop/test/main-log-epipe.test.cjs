const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('main logger survives a closed stdout/stderr pipe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-main-log-'));
  const script = `
    const { installMainLogger } = require('./main-log.cjs');
    installMainLogger(process.env.YZ_TEST_LOG_DIR);
    const fail = () => { const err = new Error('broken pipe'); err.code = 'EPIPE'; throw err; };
    process.stdout.write = fail;
    process.stderr.write = fail;
    console.log('stdout after close');
    console.error('stderr after close');
  `;
  try {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, YZ_TEST_LOG_DIR: dir },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const log = fs.readFileSync(path.join(dir, 'logs', `main-${new Date().toISOString().slice(0, 10)}.log`), 'utf8');
    assert.match(log, /stdout after close/);
    assert.match(log, /stderr after close/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
