'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);

function walkJs(dir, out) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(item.name)) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walkJs(full, out);
    else if (/\.(js|cjs|mjs)$/i.test(item.name)) out.push(full);
  }
}

let errors = 0;

// 1. Validate package.json
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (pkg.name !== 'wuxian-huabu') {
    console.error('[check] package.json name should remain "wuxian-huabu" for userData compatibility');
    errors++;
  }
} catch (e) {
  console.error('[check] package.json parse failed:', e.message);
  errors++;
}

// 2. Check all JS/CJS/MJS syntax and MG-WM remnants
const jsFiles = [];
walkJs(ROOT, jsFiles);
jsFiles.sort();

for (const file of jsFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    console.error(`[check] SYNTAX ERROR in ${rel}:\n${res.stderr || res.stdout}`);
    errors++;
  }
  const txt = fs.readFileSync(file, 'utf8');
  if (!rel.startsWith('scripts/') && !rel.startsWith('tests/') && /MG-WM|__MG_WM/.test(txt)) {
    console.error(`[check] MG-WM remnant found in ${rel}`);
    errors++;
  }
}

// 3. Verify every <script src="..."> in index.html exists
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\s+src=["']([^"']+)["']\s*><\/script>/gi)].map(m => m[1]);
for (const src of scripts) {
  const target = path.join(ROOT, ...src.split('/'));
  if (!fs.existsSync(target)) {
    console.error(`[check] index.html script missing on disk: ${src}`);
    errors++;
  }
}

if (errors > 0) {
  console.error(`[check] FAILED with ${errors} error(s)`);
  process.exit(1);
}

console.log(`[check] PASSED: ${jsFiles.length} JS/CJS files syntax-checked, ${scripts.length} index.html scripts verified, 0 MG-WM remnants.`);
