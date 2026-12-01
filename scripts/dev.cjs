'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const binName = process.platform === 'win32' ? 'electron.cmd' : 'electron';
const localElectron = path.join(ROOT, 'node_modules', '.bin', binName);

if (!fs.existsSync(localElectron)) {
  console.error('[dev] Local Electron binary not found at:', localElectron);
  console.error('[dev] Run `npm.cmd install` inside the project directory first.');
  process.exit(1);
}

const env = Object.assign({}, process.env, { SANTIAN_DEV: '1' });
const args = ['.', ...process.argv.slice(2)];

const child = spawn(localElectron, args, {
  cwd: ROOT,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32'
});

child.on('exit', (code) => process.exit(code == null ? 0 : code));
