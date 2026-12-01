'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

let electronBin = '';
try {
  electronBin = require(path.join(ROOT, 'node_modules', 'electron'));
} catch (err) {
  console.error('[dev] Local Electron package not found in node_modules.');
  console.error('[dev] Run `npm.cmd install` inside the project directory first.');
  process.exit(1);
}

if (!electronBin || typeof electronBin !== 'string' || !fs.existsSync(electronBin)) {
  console.error('[dev] Electron executable not found at:', electronBin);
  console.error('[dev] Run `npm.cmd install` inside the project directory first.');
  process.exit(1);
}

const env = Object.assign({}, process.env, { SANTIAN_DEV: '1' });
const args = ['.', ...process.argv.slice(2)];

const child = spawn(electronBin, args, {
  cwd: ROOT,
  env,
  stdio: 'inherit',
  windowsHide: false
});

child.on('exit', (code) => process.exit(code == null ? 0 : code));
