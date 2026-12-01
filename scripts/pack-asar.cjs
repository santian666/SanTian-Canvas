'use strict';

/**
 * Pure Node.js ASAR packer & verifier (no external dependencies).
 * Packs runtime files into dist/app.asar and verifies every entry byte size.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_ASAR = path.join(DIST_DIR, 'app.asar');

const INCLUDE_TOP = new Set([
  'package.json',
  'boot.cjs',
  'bootGuard.cjs',
  'main.cjs',
  'preload.cjs',
  'index.html',
  'main',
  'styles',
  'src',
  'assets'
]);

function collectFiles(absDir, relPrefix, filesOut) {
  const entries = fs.readdirSync(absDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const rel = relPrefix ? relPrefix + '/' + entry.name : entry.name;
    if (!relPrefix && !INCLUDE_TOP.has(entry.name)) continue;
    const full = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, rel, filesOut);
    } else if (entry.isFile()) {
      filesOut.push({ rel, full, data: fs.readFileSync(full) });
    }
  }
}

function buildAsar(files) {
  const header = { files: {} };
  let offset = 0;

  for (const f of files) {
    const parts = f.rel.split('/');
    let cur = header;
    for (let i = 0; i < parts.length - 1; i++) {
      const dirName = parts[i];
      if (!cur.files[dirName]) cur.files[dirName] = { files: {} };
      cur = cur.files[dirName];
    }
    const leaf = parts[parts.length - 1];
    cur.files[leaf] = {
      size: f.data.length,
      offset: String(offset)
    };
    offset += f.data.length;
  }

  const jsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const alignedLen = Math.ceil(jsonBuf.length / 4) * 4;
  const padLen = alignedLen - jsonBuf.length;

  // ASAR Chromium Pickle header:
  // [4B payloadSize=4][4B headerSize][4B payloadSize=alignedLen+8][4B jsonLen][jsonBuf][padding]
  const pre = Buffer.alloc(16 + alignedLen);
  pre.writeUInt32LE(4, 0);
  pre.writeUInt32LE(alignedLen + 8, 4);
  pre.writeUInt32LE(alignedLen + 4, 8);
  pre.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(pre, 16);
  if (padLen > 0) pre.fill(0, 16 + jsonBuf.length);

  return Buffer.concat([pre, ...files.map(f => f.data)]);
}

function verifyAsar(asarPath, expectedFiles) {
  const buf = fs.readFileSync(asarPath);
  const headerSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.slice(16, 16 + jsonLen).toString('utf8'));
  const dataOffset = 8 + headerSize;

  let verified = 0;
  for (const f of expectedFiles) {
    const parts = f.rel.split('/');
    let cur = header;
    for (const p of parts) {
      cur = cur && cur.files ? cur.files[p] : null;
    }
    if (!cur || typeof cur.size !== 'number') {
      throw new Error('Missing entry in packed ASAR: ' + f.rel);
    }
    if (cur.size !== f.data.length) {
      throw new Error(`Size mismatch for ${f.rel}: expected ${f.data.length}, got ${cur.size}`);
    }
    const off = dataOffset + parseInt(cur.offset, 10);
    const slice = buf.slice(off, off + cur.size);
    if (!slice.equals(f.data)) {
      throw new Error('Byte content mismatch for ' + f.rel);
    }
    verified++;
  }
  return { totalBytes: buf.length, verified };
}

const files = [];
collectFiles(ROOT, '', files);
fs.mkdirSync(DIST_DIR, { recursive: true });
const outBuf = buildAsar(files);
fs.writeFileSync(OUT_ASAR, outBuf);
const result = verifyAsar(OUT_ASAR, files);

console.log(`[pack-asar] Packed ${result.verified} files -> ${OUT_ASAR} (${result.totalBytes} bytes, verified 100%)`);
