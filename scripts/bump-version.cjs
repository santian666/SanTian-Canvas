'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PKG_PATH = path.join(ROOT, 'package.json');
const LOCK_PATH = path.join(ROOT, 'package-lock.json');

function bumpSemver(ver, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(ver || '').trim());
  if (!m) throw new Error('Invalid semver: ' + ver);
  let major = parseInt(m[1], 10);
  let minor = parseInt(m[2], 10);
  let patch = parseInt(m[3], 10);
  const mode = String(kind || 'patch').toLowerCase();
  if (mode === 'major') { major += 1; minor = 0; patch = 0; }
  else if (mode === 'minor') { minor += 1; patch = 0; }
  else { patch += 1; }
  return major + '.' + minor + '.' + patch;
}

function main() {
  const mode = process.argv[2] || 'patch';
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  const oldVer = pkg.version;
  const newVer = bumpSemver(oldVer, mode);
  pkg.version = newVer;
  fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  if (fs.existsSync(LOCK_PATH)) {
    const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
    lock.version = newVer;
    if (lock.packages && lock.packages['']) {
      lock.packages[''].version = newVer;
    }
    fs.writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  }

  console.log(oldVer + ' -> ' + newVer);
}

main();
