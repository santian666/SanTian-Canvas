'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const asyncTests = [];

function test(name, fn) {
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      asyncTests.push({ name, promise: res });
    } else {
      passed++;
      console.log('  PASS', name);
    }
  } catch (err) {
    failed++;
    console.error('  FAIL', name, '\n   ', err && err.stack ? err.stack : err);
  }
}

// =========================================================================
// 1. Backend CommonJS Unit Tests (bootGuard, security, projectsStore, media)
// =========================================================================

const bootGuard = require(path.join(ROOT, 'bootGuard.cjs'));
const security = require(path.join(ROOT, 'main', 'security.cjs'));
const { createProjectsStore } = require(path.join(ROOT, 'main', 'projectsStore.cjs'));
const mediaBackend = require(path.join(ROOT, 'main', 'media.cjs'));
const updater = require(path.join(ROOT, 'main', 'updater.cjs'));
const cookieVaultMod = require(path.join(ROOT, 'main', 'cookieVault.cjs'));

test('bootGuard blocks inspect / remote debugging / NODE_OPTIONS injection', () => {
  assert.strictEqual(bootGuard({ argv: ['SanTian.exe'], execArgv: [], env: {} }).拒, false);
  assert.strictEqual(bootGuard({ argv: ['SanTian.exe', '--inspect=9229'], execArgv: [], env: {} }).拒, true);
  assert.strictEqual(bootGuard({ argv: ['SanTian.exe'], execArgv: ['--inspect-brk'], env: {} }).拒, true);
  assert.strictEqual(bootGuard({ argv: ['SanTian.exe'], execArgv: [], env: { NODE_OPTIONS: '--require ./x.js' } }).拒, true);
  assert.strictEqual(bootGuard({ argv: ['C:\\Program Files\\SanTian\\SanTian.exe'], execArgv: [], env: { NODE_OPTIONS: '--max-old-space-size=4096' } }).拒, false);
});

test('main/security.cjs enforces main window + file:// root origin on IPC', () => {
  const mainWc = { id: 1 };
  const guestWc = { id: 2 };
  const wins = [{ __acMain: true, webContents: mainWc }];
  const rootUrl = pathToFileURL(path.join(ROOT, 'index.html')).toString();

  assert.strictEqual(
    security.isMainSender({ sender: mainWc, senderFrame: { url: rootUrl } }, () => wins, ROOT),
    true
  );
  assert.strictEqual(
    security.isMainSender({ sender: guestWc, senderFrame: { url: rootUrl } }, () => wins, ROOT),
    false
  );
  assert.strictEqual(
    security.isMainSender({ sender: mainWc, senderFrame: { url: 'https://www.doubao.com/' } }, () => wins, ROOT),
    false
  );
  assert.strictEqual(
    security.isMainSender({ sender: mainWc, senderFrame: { url: 'file:///C:/other/evil.html' } }, () => wins, ROOT),
    false
  );

  assert.strictEqual(
    security.cleanGuestUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) SanTianCanvas/33.4.11 Chrome/130.0.6723.191 Electron/33.4.11 Safari/537.36'),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.191 Safari/537.36'
  );
  assert.strictEqual(
    security.cleanGuestUserAgent('Mozilla/5.0 SanTian Canvas/1.0.0 Chrome/130.0.0.0 wuxian-huabu/1.0.0 Safari/537.36'),
    'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36'
  );
  const hints = security.buildGuestClientHints('130.0.6723.191', 'win32');
  assert.ok(hints.secChUa.includes('"Google Chrome";v="130"'));
  assert.ok(hints.secChUaFullVersionList.includes('"Google Chrome";v="130.0.6723.191"'));
  assert.strictEqual(hints.secChUaPlatform, '"Windows"');
  assert.strictEqual(hints.acceptLanguage, 'zh-CN,zh;q=0.9,en;q=0.8');

  const handlers = {};
  const fakeIpc = {
    handle: (ch, fn) => { handlers[ch] = fn; },
    on: (ch, fn) => { handlers[ch] = fn; }
  };
  const guards = security.createIpcGuards(fakeIpc, () => wins, ROOT);
  guards.handleMain('desktop:testPing', () => 'pong');

  return Promise.all([
    handlers['desktop:testPing']({ sender: mainWc, senderFrame: { url: rootUrl } }).then((v) => assert.strictEqual(v, 'pong')),
    handlers['desktop:testPing']({ sender: guestWc, senderFrame: { url: rootUrl } }).then(
      () => { throw new Error('Should have rejected unauthorized sender'); },
      (err) => { assert.match(String(err.message), /unauthorized sender/i); }
    )
  ]);
});

test('main/projectsStore.cjs atomic write, .bak corrupt recovery, remove, listKeys', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'santian-store-'));
  try {
    const store = createProjectsStore(tmp);
    await store.writeAtomic('ac.projects.v1', JSON.stringify({ items: [{ id: 'p1', kind: 'proj', name: 'A' }] }));
    const r1 = store.readSync('ac.projects.v1');
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.fromBak, false);
    assert.strictEqual(JSON.parse(r1.value).items[0].name, 'A');

    // Second write rotates A into .bak
    await store.writeAtomic('ac.projects.v1', JSON.stringify({ items: [{ id: 'p1', kind: 'proj', name: 'B' }] }));
    const primaryFile = store.keyToFile('ac.projects.v1');
    // Corrupt primary JSON
    fs.writeFileSync(primaryFile, '{broken_json', 'utf8');
    const recovered = store.readSync('ac.projects.v1');
    assert.strictEqual(recovered.ok, true);
    assert.strictEqual(recovered.fromBak, true);
    assert.strictEqual(JSON.parse(recovered.value).items[0].name, 'A');

    // Safe key sanitization prevents path traversal
    const evilFile = store.keyToFile('../../../../Windows/System32');
    assert.strictEqual(path.dirname(evilFile), store.projectsDir);

    await store.writeAtomic('ac.canvas.p.p1', JSON.stringify({ nodes: [], edges: [] }));
    const keys = store.listKeys();
    assert.ok(keys.some((k) => k.name === 'manifest.json'));
    assert.ok(keys.some((k) => k.name.startsWith('doc_')));

    store.remove('ac.canvas.p.p1');
    assert.strictEqual(store.readSync('ac.canvas.p.p1').value, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main/media.cjs scanOrphansInDir & pruneOrphansInDir enforce safety & accuracy', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'santian-media-'));
  try {
    fs.writeFileSync(path.join(tmp, 'r-keep1.png'), Buffer.alloc(100, 1));
    fs.writeFileSync(path.join(tmp, 'r-keep1.t.jpg'), Buffer.alloc(40, 2));
    fs.writeFileSync(path.join(tmp, 'r-orphan1.png'), Buffer.alloc(250, 3));
    fs.writeFileSync(path.join(tmp, 'r-orphan1.t.png'), Buffer.alloc(30, 4));
    fs.writeFileSync(path.join(tmp, 'unrelated-note.txt'), 'keep me');

    const scan = mediaBackend.scanOrphansInDir(tmp, ['med://keep1.png'], 0);
    assert.strictEqual(scan.totalFiles, 5);
    assert.strictEqual(scan.orphanCount, 2);
    assert.strictEqual(scan.orphanBytes, 280);
    const orphanNames = scan.files.map((f) => f.name).sort();
    assert.deepStrictEqual(orphanNames, ['r-orphan1.png', 'r-orphan1.t.png']);

    const pruneRes = await mediaBackend.pruneOrphansInDir(
      tmp,
      ['r-orphan1.png', '../evil.png', 'unrelated-note.txt'],
      null
    );
    assert.strictEqual(pruneRes.removed, 1);
    assert.strictEqual(pruneRes.freedBytes, 250);
    assert.strictEqual(pruneRes.errors.length, 2);
    assert.strictEqual(fs.existsSync(path.join(tmp, 'r-keep1.png')), true);
    assert.strictEqual(fs.existsSync(path.join(tmp, 'r-keep1.t.jpg')), true);
    assert.strictEqual(fs.existsSync(path.join(tmp, 'unrelated-note.txt')), true);
    assert.strictEqual(fs.existsSync(path.join(tmp, 'r-orphan1.png')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main/updater.cjs semver, trusted host validation, SHA-256 verification & asset selection', async () => {
  assert.strictEqual(updater.compareSemver('1.0.1', '1.0.0'), 1);
  assert.strictEqual(updater.compareSemver('v1.2.0', '1.1.9'), 1);
  assert.strictEqual(updater.compareSemver('v1.0.0', '1.0.0'), 0);
  assert.strictEqual(updater.compareSemver('1.0.0', '1.0.1'), -1);

  assert.strictEqual(updater.isTrustedGitHubDownloadHost('github.com'), true);
  assert.strictEqual(updater.isTrustedGitHubDownloadHost('objects.githubusercontent.com'), true);
  assert.strictEqual(updater.isTrustedGitHubDownloadHost('evil.com'), false);
  assert.throws(() => updater.validateTrustedUpdateURL('http://github.com/a.exe'));
  assert.throws(() => updater.validateTrustedUpdateURL('https://evil.com/a.exe'));
  assert.ok(updater.validateTrustedUpdateURL('https://github.com/santian666/SanTian-Canvas/releases/download/v1.0.1/Setup.exe'));

  const picked = updater.pickReleaseAsset([
    { name: 'notes.txt', browser_download_url: 'https://github.com/santian666/SanTian-Canvas/releases/download/v1.0.1/notes.txt', size: 10 },
    { name: 'fake.exe', browser_download_url: 'https://evil.com/fake.exe', size: 100 },
    { name: 'SanTian-Canvas-1.0.1-Setup.exe', browser_download_url: 'https://github.com/santian666/SanTian-Canvas/releases/download/v1.0.1/SanTian-Canvas-1.0.1-Setup.exe', size: 999, digest: 'sha256:' + 'a'.repeat(64) }
  ]);
  assert.ok(picked);
  assert.strictEqual(picked.name, 'SanTian-Canvas-1.0.1-Setup.exe');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'santian-upd-'));
  try {
    const f = path.join(tmp, 'test.bin');
    const content = Buffer.from('hello-santian-updater');
    fs.writeFileSync(f, content);
    const expected = require('crypto').createHash('sha256').update(content).digest('hex');
    assert.strictEqual(await updater.verifyFileSHA256(f, 'sha256:' + expected), true);
    let rejected = false;
    try { await updater.verifyFileSHA256(f, 'sha256:' + '0'.repeat(64)); } catch (e) { rejected = true; }
    assert.strictEqual(rejected, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
// 2. Frontend Browser-Sandbox VM Smoke Tests
// =========================================================================

function createBrowserSandbox(withDesktopStore) {
  const lsData = Object.create(null);
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
    setItem: (k, v) => { lsData[k] = String(v); },
    removeItem: (k) => { delete lsData[k]; }
  };

  const fileStoreMem = Object.create(null);
  const desktop = withDesktopStore ? {
    isElectron: true,
    acDev: true,
    storeReadSync: (k) => ({
      ok: true,
      value: Object.prototype.hasOwnProperty.call(fileStoreMem, k) ? fileStoreMem[k] : null,
      fromBak: false
    }),
    storeWriteSync: (k, text) => { fileStoreMem[k] = String(text); return { ok: true }; },
    storeWrite: (k, text) => { fileStoreMem[k] = String(text); return Promise.resolve({ ok: true }); },
    storeRemove: (k) => { delete fileStoreMem[k]; return Promise.resolve({ ok: true, removed: 1 }); },
    recipe: () => Promise.resolve(null),
    secret: () => ({ ok: false, plain: true, why: 'test' }),
    evalInDoubao: () => Promise.resolve({ ok: true, result: null }),
    evalInAccountPage: () => Promise.resolve({ ok: true, result: null })
  } : null;

  const winObj = {
    AC: {},
    localStorage,
    desktop,
    location: { href: 'file:///index.html' },
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (f) => setTimeout(f, 0),
    devicePixelRatio: 1,
    innerWidth: 1440,
    innerHeight: 900,
    performance: { now: () => Date.now() },
    document: {
      createElement: () => ({
        style: {},
        classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
        addEventListener: () => {},
        appendChild: () => {},
        setAttribute: () => {},
        getContext: () => ({
          measureText: (s) => ({ width: String(s || '').length * 8 }),
          save: () => {}, restore: () => {}
        })
      }),
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      body: { appendChild: () => {} }
    },
    Image: function () {},
    Blob: function (parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    AudioContext: null,
    webkitAudioContext: null
  };
  winObj.window = winObj;
  winObj.self = winObj;
  winObj.globalThis = winObj;

  const ctx = vm.createContext(winObj);
  ctx.console = console;
  ctx.setTimeout = setTimeout;
  ctx.clearTimeout = clearTimeout;
  ctx.setInterval = setInterval;
  ctx.clearInterval = clearInterval;

  const scriptsToLoad = [
    'src/core/util.js',
    'src/core/recipe.js',
    'src/core/media.js',
    'src/core/camera.js',
    'src/core/prefs.js',
    'src/core/model.js',
    'src/core/spatialIndex.js',
    'src/core/videoChrome.js',
    'src/core/history.js',
    'src/core/storage.js',
    'src/core/projects.js',
    'src/core/renderer.js',
    'src/core/hit.js',
    'src/core/commands.js',
    'src/core/ai.js',
    'src/core/webChannelBase.js',
    'src/inject/doubaoInject.js',
    'src/core/doubaoWeb.js',
    'src/inject/museInject.js',
    'src/core/museWeb.js',
    'src/core/channels.js',
    'src/ui/genPanelMention.js'
  ];

  for (const rel of scriptsToLoad) {
    const code = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }

  return { ctx, AC: ctx.AC, lsData, fileStoreMem };
}

function makeFakeApp(AC) {
  const doc = new AC.Doc('Test Canvas');
  const app = {
    doc,
    camera: doc.camera,
    selection: new AC.Selection(),
    selectedEdges: [],
    hotEdges: {},
    measureCtx: { measureText: (s) => ({ width: String(s || '').length * 8 }), font: '' },
    renderer: { invalidate: () => {}, guides: null },
    ui: { refresh: () => {}, toast: () => {}, setSavedState: () => {} },
    editor: { close: () => {}, active: false },
    onHistoryChange: () => {}
  };
  app.history = new AC.History(app);
  app.storage = new AC.Storage(app);
  app.hit = new AC.Hit(app);
  app.cmd = new AC.Cmd(app);
  return app;
}

test('AC.History: 35 mutations across keyframes, drag mutation commit, undo/redo, collectRefs', () => {
  const { AC } = createBrowserSandbox(true);
  const app = makeFakeApp(AC);

  // Add 35 nodes via history.push (crosses keyframe boundary 15 and 30)
  for (let i = 0; i < 35; i++) {
    app.history.push();
    const n = AC.makeNode('image', i * 100, i * 50, { src: `med://img${i}.png` });
    app.doc.add(n);
  }
  const finalJson = app.history.json();
  assert.strictEqual(app.doc.nodes.length, 35);

  // Verify delta entries exist in undoStack alongside keyframes
  assert.ok(app.history.undoStack.some((e) => e && e.kind === 'delta'));
  assert.ok(app.history.undoStack.some((e) => e && e.kind === 'full'));

  // Direct drag mutation between snapshot() and commit() MUST commit (tests bug fix!)
  const firstNode = app.doc.nodes[0];
  app.history.snapshot();
  firstNode.x += 123;
  app.history.commit();
  assert.strictEqual(app.doc.nodes[0].x, 123);

  // No-op snapshot+commit should NOT push duplicate
  const lenBeforeNoop = app.history.undoStack.length;
  app.history.snapshot();
  app.history.commit();
  assert.strictEqual(app.history.undoStack.length, lenBeforeNoop);

  // Undo drag back to x=0
  assert.strictEqual(app.history.undo(), true);
  assert.strictEqual(app.doc.nodes[0].x, 0);

  // Redo drag back to x=123
  assert.strictEqual(app.history.redo(), true);
  assert.strictEqual(app.doc.nodes[0].x, 123);

  // Collect refs from history
  const refs = app.history.collectRefs();
  assert.ok(refs.has('med://img0.png'));
  assert.ok(refs.has('med://img34.png'));

  // Undo all 36 steps back to empty doc, then redo all 36 back to final state
  assert.strictEqual(app.history.undo(), true);
  assert.strictEqual(app.history.json(), finalJson);
  for (let i = 0; i < 35; i++) assert.strictEqual(app.history.undo(), true);
  assert.strictEqual(app.doc.nodes.length, 0);
  for (let i = 0; i < 35; i++) assert.strictEqual(app.history.redo(), true);
  assert.strictEqual(app.history.json(), finalJson);
});

test('AC.SpatialIndex + AC.Hit: 300 nodes query matches brute-force 100%', () => {
  const { AC } = createBrowserSandbox(true);
  const app = makeFakeApp(AC);
  app.camera.viewport(1440, 900);

  for (let i = 0; i < 300; i++) {
    const col = i % 20;
    const row = Math.floor(i / 20);
    app.doc.add(AC.makeNode('image', col * 600, row * 400, { w: 480, h: 270 }));
  }

  // Test point hits at various nodes
  for (const idx of [0, 77, 150, 299]) {
    const n = app.doc.nodes[idx];
    const sp = app.camera.toScreen(n.x + 100, n.y + 100);
    const hit = app.hit.nodeAt(sp);
    assert.ok(hit, `Expected hit at node ${idx}`);
    assert.strictEqual(hit.id, n.id);
  }

  // Test moving a node updates spatial index cleanly
  const moved = app.doc.nodes[10];
  moved.x = 20000;
  moved.y = 20000;
  const movedHit = app.hit.nodeAt(app.camera.toScreen(20100, 20100));
  assert.strictEqual(movedHit && movedHit.id, moved.id);

  // Test marquee rect query matches brute-force overlap
  const rect = { x: 500, y: 300, w: 2000, h: 1200 };
  const indexedHits = app.hit.nodesInRect(rect).map((n) => n.id).sort();
  const bruteHits = app.doc.nodes.filter((n) => !n.hidden && AC.rectsOverlap(n, rect)).map((n) => n.id).sort();
  assert.deepStrictEqual(indexedHits, bruteHits);
});

test('AC.Storage + AC.Projects: desktop file store, legacy localStorage migration & browser fallback', async () => {
  // Desktop mode with legacy localStorage data -> migrates to fileStoreMem
  const desk = createBrowserSandbox(true);
  const legacyDoc = { schema: 2, title: '老工程', nodes: [{ id: 'n1', type: 'image', x: 0, y: 0, w: 480, h: 270, src: 'med://old1.png' }], edges: [] };
  desk.lsData['ac.canvas.v1'] = JSON.stringify(legacyDoc);
  desk.AC.Projects.ensure();
  const cur = desk.AC.Projects.current();
  assert.ok(cur);
  assert.strictEqual(cur.name, '老工程');
  const app = makeFakeApp(desk.AC);
  app.storage.key = desk.AC.Projects.docKey(cur);
  const loaded = app.storage.load();
  assert.strictEqual(loaded.nodes[0].src, 'med://old1.png');

  // New write goes to desktop fileStoreMem
  app.doc.applyJSON(loaded, false);
  app.doc.add(desk.AC.makeNode('text', 10, 10, { text: 'hello' }));
  app.storage.flush(true);
  assert.ok(desk.fileStoreMem[app.storage.key]);
  assert.strictEqual(JSON.parse(desk.fileStoreMem[app.storage.key]).nodes.length, 2);

  // Browser fallback (no desktop bridge) writes to localStorage
  const web = createBrowserSandbox(false);
  const webApp = makeFakeApp(web.AC);
  webApp.doc.add(web.AC.makeNode('note', 0, 0, { text: 'browser-note' }));
  webApp.storage.flush(true);
  assert.ok(web.lsData[webApp.storage.key]);
  assert.strictEqual(JSON.parse(web.lsData[webApp.storage.key]).nodes[0].text, 'browser-note');
});

test('AC.Media.collectLiveRefs aggregates refs across doc, history, all projects, and 未落卡', () => {
  const { AC } = createBrowserSandbox(true);
  const app = makeFakeApp(AC);

  // Project 1 saved on disk
  const p1 = AC.Projects.createProject('项目一');
  const p1Key = AC.Projects.docKey(p1);
  AC.desktopApi().storeWriteSync(p1Key, JSON.stringify({
    schema: 2, title: '项目一',
    nodes: [{ id: 'a1', type: 'image', src: 'med://proj1img.png' }],
    edges: []
  }));

  // Current doc + history undo ref + 未落卡 ref
  app.doc.add(AC.makeNode('image', 0, 0, { src: 'med://cur1.png' }));
  app.history.push();
  app.doc.removeNodes([app.doc.nodes[0].id]); // cur1.png is now only in history!
  app.doc.add(AC.makeNode('video', 100, 0, { src: 'med://cur2.mp4' }));
  AC.未落卡.加({ ref: 'med://orphan-card.png', kind: 'image' });

  const res = AC.Media.collectLiveRefs(app);
  assert.strictEqual(res.unreadableProjects.length, 0);
  const set = new Set(res.refs);
  assert.ok(set.has('med://proj1img.png'));
  assert.ok(set.has('med://cur1.png'));
  assert.ok(set.has('med://cur2.mp4'));
  assert.ok(set.has('med://orphan-card.png'));
});

test('AC.Channels registry pre-registers doubao/api/muse and supports custom adapters', () => {
  const { AC } = createBrowserSandbox(true);
  assert.deepStrictEqual(Array.from(AC.Channels.labels()), ['豆包生成', 'API生成', 'Muse生成']);
  assert.strictEqual(AC.Channels.byLabel('Muse生成'), 'muse');
  assert.strictEqual(AC.Channels.get('doubao').adapter(), AC.webGen);
  assert.strictEqual(AC.Channels.get('api').adapter(), AC.ai);
  assert.strictEqual(AC.Channels.get('muse').adapter(), AC.museWeb);

  AC.Channels.register('comfy', { label: 'ComfyUI本地', kind: 'api', supports: { image: true } });
  assert.strictEqual(AC.Channels.byLabel('ComfyUI本地'), 'comfy');
  assert.strictEqual(AC.Channels.resolve('ComfyUI本地').id, 'comfy');
});

test('AC.Inject.doubao & AC.Inject.muse scripts & isolated evalPart execute with zero ReferenceError', () => {
  const { AC } = createBrowserSandbox(true);

  const dScripts = AC.webGen.scripts();
  assert.ok(dScripts.write && dScripts.send && dScripts.wait && dScripts.upload && dScripts.wm);
  assert.strictEqual(AC.webGen.evalPart('assetKey', ['https://p3.doubao.com/foo/bar.png~tplv-abc.png?x=1']), '/foo/bar.png');
  assert.strictEqual(AC.webGen.evalPart('isTempId', ['local_123']), true);
  assert.strictEqual(AC.webGen.evalPart('isTempId', ['682345678901']), false);

  const sSrc = AC.museWeb.submitSrc({ prompt: 'hello', baseline: [] });
  const wSrc = AC.museWeb.waitSrc({ baseline: [], ms: 1000, count: 1 });
  assert.ok(sSrc.includes('submitFn') && wSrc.includes('waitFn'));
  assert.strictEqual(AC.museWeb.evalPart('tid', ['https://muse.ai/thread/abc-123']), 'abc-123');
  assert.strictEqual(AC.museWeb.evalPart('像不像', ['aaaa', 'aaaa']), 1);
  assert.strictEqual(AC.museWeb.evalPart('像不像', ['aaaa', 'zzzz']), 0);
});

test('AC.GenMention pure helpers parse @mentions, names, shots, marks, and stripMention', () => {
  const { AC } = createBrowserSandbox(true);
  const GM = AC.GenMention;

  const found = [];
  GM.eachMention('你好 @[陆伯山] 和 @小禾，看看', (nm) => found.push(nm));
  assert.deepStrictEqual(found, ['陆伯山', '小禾']);

  assert.strictEqual(GM.nameFromPrompt('@[陆伯山] 穿旧布衣', { '别人': 1 }), '陆伯山');
  assert.strictEqual(GM.shotNameFromPrompt('003-10秒 镜头推进'), '画面3');

  const marked = GM.renumberMarks('@[陆伯山] 和 @小禾', {
    '陆伯山': { text: '【参考图1】' },
    '小禾': { text: '【参考图2】' }
  });
  assert.strictEqual(marked, '@[陆伯山]【参考图1】 和 @小禾【参考图2】');
  assert.strictEqual(GM.stripMention(marked, '陆伯山'), ' 和 @小禾【参考图2】');
});

test('main/cookieVault.cjs multi-platform auth detection, normalization & encrypted snapshot persistence', () => {
  assert.strictEqual(
    cookieVaultMod.checkAuthCookies([{ name: 'sessionid', value: 'abc', domain: '.doubao.com' }], 'doubao').logged,
    true
  );
  assert.strictEqual(
    cookieVaultMod.checkAuthCookies([{ name: 'sessionid', value: 'abc', domain: '.doubao.com' }], 'gpt').logged,
    false
  );
  assert.strictEqual(
    cookieVaultMod.checkAuthCookies([{ name: '__Secure-next-auth.session-token', value: 'tok', domain: '.chatgpt.com' }], 'gpt').logged,
    true
  );
  assert.strictEqual(
    cookieVaultMod.checkAuthCookies([{ name: 'hatch_session', value: 'h1', domain: 'muse.ai' }], 'muse').logged,
    true
  );
  assert.strictEqual(
    cookieVaultMod.checkAuthCookies([{ name: 'sid_tt', value: 'd1', domain: '.dola.com' }], 'dola').logged,
    true
  );

  const parsed = cookieVaultMod.parseCookieHeader('Cookie: a=1; Path=/; b=hello=world; SameSite=Lax', 'https://muse.ai/');
  assert.deepStrictEqual(parsed.map((x) => [x.name, x.value, x.domain]), [
    ['a', '1', 'muse.ai'],
    ['b', 'hello=world', 'muse.ai']
  ]);
  assert.strictEqual(cookieVaultMod.formatCookieHeader(parsed, 'muse.ai'), 'a=1; b=hello=world');

  const hostNorm = cookieVaultMod.normalizeCookieForSet({
    name: '__Host-csrf', value: 'xyz', domain: 'chatgpt.com', path: '/api', secure: false, sameSite: 'none'
  }, 'https://chatgpt.com/');
  assert.strictEqual(hostNorm.secure, true);
  assert.strictEqual(hostNorm.path, '/');
  assert.strictEqual(hostNorm.sameSite, 'no_restriction');
  assert.strictEqual('domain' in hostNorm, false);

  const subNorm = cookieVaultMod.normalizeCookieForSet({
    name: 'sessionid', value: 'v1', domain: '.doubao.com', path: '/', hostOnly: false, httpOnly: true, secure: true
  }, 'https://www.doubao.com/');
  assert.strictEqual(subNorm.domain, '.doubao.com');
  assert.strictEqual(subNorm.httpOnly, true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'santian-ckvault-'));
  try {
    const fakeSafe = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(String(s), 'utf8'),
      decryptString: (b) => Buffer.from(b).toString('utf8')
    };
    const vault = cookieVaultMod.createCookieVault(tmp, fakeSafe);
    const saveRes = vault.saveSnapshot('acc_test_1', 'gpt', [
      { name: '__Secure-next-auth.session-token', value: 'secret-tok', domain: '.chatgpt.com', path: '/', secure: true, httpOnly: true }
    ]);
    assert.strictEqual(saveRes.ok, true);
    assert.strictEqual(saveRes.encrypted, true);
    const snap = vault.loadSnapshot('acc_test_1');
    assert.ok(snap && snap.cookies.length === 1);
    assert.strictEqual(snap.cookies[0].value, 'secret-tok');
    assert.strictEqual(vault.deleteSnapshot('acc_test_1'), true);
    assert.strictEqual(vault.loadSnapshot('acc_test_1'), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AC.Prefs & AC.Accounts.setActive sync default node channel with selected account platform', () => {
  const { AC } = createBrowserSandbox(true);
  assert.strictEqual(AC.Prefs.channelForProvider('doubao'), 'doubao');
  assert.strictEqual(AC.Prefs.channelForProvider('muse'), 'muse');
  assert.strictEqual(AC.Prefs.channelForProvider('ark'), 'api');
  assert.strictEqual(AC.Prefs.channelForProvider('openai'), 'api');
  assert.strictEqual(AC.Prefs.channelForProvider('dola'), null);
  assert.strictEqual(AC.Prefs.channelForProvider('gpt'), null);

  const db = AC.Accounts.add({ name: '豆包-01', provider: 'doubao', enabled: true });
  assert.strictEqual(AC.Prefs.chan(), 'doubao');

  const ms = AC.Accounts.add({ name: 'Muse-01', provider: 'muse', enabled: true });
  AC.Accounts.setActive(ms.id);
  assert.strictEqual(AC.Prefs.chan(), 'muse');

  AC.Accounts.setActive(db.id);
  assert.strictEqual(AC.Prefs.chan(), 'doubao');

  const ark = AC.Accounts.add({ name: '方舟-01', provider: 'ark', enabled: true });
  AC.Accounts.setActive(ark.id);
  assert.strictEqual(AC.Prefs.chan(), 'api');

  const dola = AC.Accounts.add({ name: 'DOLA-01', provider: 'dola', enabled: true });
  AC.Accounts.setActive(dola.id);
  assert.strictEqual(AC.Prefs.chan(), 'api');
});

test('AC.webGen.claimOf mines async follow-up/chain/ws Doubao videos after confirm without cross-chat leaks', () => {
  const { AC } = createBrowserSandbox(true);
  const prompt = '生成一条15秒竖屏梦幻城市夜景视频，以雨后街道和流动光影营造氛围';
  const cid = '3845111222333444';
  const otherCid = '9999888877776666';
  const since = 10000;
  const reqs = [
    // Pre-since video in same chat must stay excluded by preSeen
    {
      url: 'https://www.doubao.com/im/chain/single?conversation_id=' + cid,
      t: 5000,
      postData: JSON.stringify({ conversation_id: cid }),
      body: JSON.stringify({ conversation_id: cid, play_url: 'https://v11-vdl.doubao.com/old.mp4' })
    },
    // Message #1 matches original prompt (tier 0/1) and only asks confirmation
    {
      url: 'https://www.doubao.com/samantha/chat/completion',
      t: 11000,
      postData: JSON.stringify({ conversation_id: cid, text: prompt }),
      body: JSON.stringify({ conversation_id: cid, text: '我将为你生成一条15秒竖屏视频，确认后我再开始生成视频。' })
    },
    // Different conversation video MUST NOT leak into this job
    {
      url: 'https://www.doubao.com/samantha/chat/completion',
      t: 15000,
      postData: JSON.stringify({ conversation_id: otherCid, text: '1' }),
      body: JSON.stringify({ conversation_id: otherCid, video_url: 'https://v11-vdl.doubao.com/other.mp4' })
    },
    // Async /im/chain GET or WS push for our cid carrying the real finished video URL
    {
      url: 'https://www.doubao.com/im/chain/single?conversation_id=' + cid,
      t: 18000,
      postData: '',
      body: JSON.stringify({
        conversation_id: cid,
        text: '你的视频生成好了。',
        video_url: 'https://v11-vdl.doubao.com/final916.mp4?mime_type=video_mp4'
      })
    }
  ];

  const claimed = AC.webGen.claimOf(reqs, prompt, true, since, false, 'https://www.doubao.com/chat/' + cid);
  assert.deepStrictEqual(Array.from(claimed), ['https://v11-vdl.doubao.com/final916.mp4?mime_type=video_mp4']);
});

test('AC.webGen.confirmSent detects literal word, manual "1" POST, and Doubao started/done replies', () => {
  const { AC } = createBrowserSandbox(true);
  const cid = 'https://www.doubao.com/chat/3845111222333444';
  const since = 10000;

  assert.strictEqual(AC.webGen.confirmSent([
    { url: 'https://www.doubao.com/samantha/chat/completion', t: 11000, postData: '{"conversation_id":"3845111222333444","text":"生成一条视频"}', body: '{"conversation_id":"3845111222333444","text":"确认后我再开始生成视频"}' }
  ], since, cid), 0);

  assert.strictEqual(AC.webGen.confirmSent([
    { url: 'https://www.doubao.com/samantha/chat/completion', t: 11500, postData: '{"conversation_id":"9999888877776666","text":"1"}', body: '{"conversation_id":"9999888877776666","text":"你的视频生成好了。"}' }
  ], since, cid), 0);

  assert.strictEqual(AC.webGen.confirmSent([
    { url: 'https://www.doubao.com/samantha/chat/completion', t: 12000, postData: '{"conversation_id":"3845111222333444","content":"{\\"text\\":\\"1\\"}"}', body: '' }
  ], since, cid), 1);

  assert.strictEqual(AC.webGen.confirmSent([
    { url: 'ws://push', t: 13000, postData: '', body: '{"conversation_id":"3845111222333444","text":"本次使用 Seedance 2.0 Mini 生成，预计等待 10 分钟。视频生成好后，我会主动发送给你。"}' }
  ], since, cid), 1);

  assert.strictEqual(AC.webGen.confirmSent([
    { url: 'https://www.doubao.com/samantha/chat/completion', t: 14000, postData: '{"text":"确认生成视频"}', body: '' }
  ], since, cid), 1);
});

test('AC.Inject.doubao.pollFn captures narrow 9:16 vertical video after "你的视频生成好了" without false ask abort', async () => {
  const { AC } = createBrowserSandbox(true);
  assert.ok(AC.webGen.scripts().wait.length > 100);
  const prompt = '生成一条15秒竖屏梦幻城市夜景视频';
  const cid = '3845111222333444';
  const videoEl = {
    tagName: 'VIDEO',
    currentSrc: 'https://v11-vdl.doubao.com/vertical916.mp4',
    src: 'https://v11-vdl.doubao.com/vertical916.mp4',
    videoWidth: 720,
    videoHeight: 1280,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 96, height: 170, top: 240, bottom: 410, left: 20, right: 116 })
  };
  const bodyText = prompt + '\n确认后我再开始生成视频\n1\n本次使用 Seedance 2.0 Mini 生成，预计等待 10 分钟。视频生成好后，我会主动发送给你。\n你的视频生成好了。';
  const domCtx = vm.createContext({
    document: {
      body: { innerText: bodyText, textContent: bodyText },
      querySelectorAll: (sel) => (sel === 'video' ? [videoEl] : [])
    },
    location: { href: 'https://www.doubao.com/chat/' + cid },
    window: { __acBaseOf: { [cid]: [] } },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  domCtx.window = domCtx;
  const script = AC.webGen.pollSrc({
    ms: 500,
    every: 20,
    video: true,
    chat: 'https://www.doubao.com/chat/' + cid,
    probe: prompt,
    ask: { probe: prompt, every: 10 },
    命名: ['rc_gen_image']
  });
  const res = await vm.runInContext(script, domCtx);
  assert.ok(res && !res.ask, 'Should not emit {ask:true} once video started/done');
  assert.strictEqual(res.videoDone, true);
  assert.strictEqual(res.videoStarted, true);
  assert.deepStrictEqual(Array.from(res.srcs), ['https://v11-vdl.doubao.com/vertical916.mp4']);
});

test('AC.Inject.muse.waitFn accepts narrow 9:16 & 16:9 videos, keeps blocking 128x128 avatar, and returns needHostFetch on HTTPS CORS', async () => {
  const { AC } = createBrowserSandbox(true);
  const avatarVid = {
    currentSrc: 'blob:https://muse.ai/avatar-128',
    src: 'blob:https://muse.ai/avatar-128',
    videoWidth: 480,
    videoHeight: 480,
    duration: 2,
    className: '',
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 128, height: 128, top: 10, left: 10 })
  };
  const vertVid = {
    currentSrc: 'https://cdn.muse.ai/out-916.mp4',
    src: 'https://cdn.muse.ai/out-916.mp4',
    videoWidth: 720,
    videoHeight: 1280,
    duration: 10,
    className: '',
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 120, height: 213, top: 200, left: 40 })
  };
  const videos = [avatarVid];
  setTimeout(() => { videos.push(vertVid); }, 100);
  const domCtx = vm.createContext({
    document: {
      body: { innerText: '' },
      documentElement: {},
      querySelectorAll: (sel) => (sel === 'video' ? videos : [])
    },
    location: { href: 'https://muse.ai/thread/t-123' },
    fetch: () => Promise.reject(new Error('CORS blocked')),
    setTimeout,
    clearTimeout
  });
  domCtx.window = domCtx;
  const waitScript = AC.WebChannelBase.buildInjectScript(
    AC.Inject.muse.PARTS,
    AC.Inject.muse.waitFn,
    [{ baseline: ['blob:https://muse.ai/avatar-128'], video: true, ms: 2500, floorMs: 0, count: 1 }],
    { injectRecipe: AC.Inject.muse.配方 }
  );
  const res = await vm.runInContext(waitScript, domCtx);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.items.length, 1);
  assert.strictEqual(res.items[0].needHostFetch, true);
  assert.strictEqual(res.items[0].remoteUrl, 'https://cdn.muse.ai/out-916.mp4');
});

test('AC.nodeModelBadge formats platform & model pills only for generated nodes and clears on file replace', () => {
  const { AC } = createBrowserSandbox(true);
  const app = makeFakeApp(AC);

  assert.strictEqual(AC.nodeModelBadge(AC.makeNode('image', 0, 0, { src: '' })), null);
  assert.strictEqual(AC.nodeModelBadge(AC.makeNode('image', 0, 0, { src: 'med://x.png', made: 'file' })), null);

  const dv = AC.makeNode('video', 0, 0, {
    src: 'med://v.mp4',
    made: 'gen',
    genBy: { chan: 'doubao', model: 'Seedance 2.0 Fast' }
  });
  assert.strictEqual(AC.nodeModelBadge(dv).chan, 'doubao');
  assert.strictEqual(AC.nodeModelBadge(dv).text, '豆包 · Seedance 2.0 Fast');

  const legacyImg = AC.makeNode('image', 0, 0, {
    src: 'med://i.png',
    made: 'gen',
    gen: { chan: 'doubao', model: 'Seedream 5.0 Flash' }
  });
  assert.strictEqual(AC.nodeModelBadge(legacyImg).text, '豆包 · Seedream 5.0 Flash');

  const museImg = AC.makeNode('image', 0, 0, {
    src: 'med://m.png',
    made: 'gen',
    genBy: { chan: 'muse', model: '' }
  });
  assert.strictEqual(AC.nodeModelBadge(museImg).chan, 'muse');
  assert.strictEqual(AC.nodeModelBadge(museImg).text, 'Muse');

  const apiTxt = AC.makeNode('text', 0, 0, {
    text: 'hello',
    genBy: { chan: 'api', model: 'gpt-4o' }
  });
  assert.strictEqual(AC.nodeModelBadge(apiTxt).chan, 'api');
  assert.strictEqual(AC.nodeModelBadge(apiTxt).text, 'API · gpt-4o');

  assert.strictEqual(AC.nodeModelBadge(AC.makeNode('text', 0, 0, { text: 'notes' })), null);
  assert.strictEqual(AC.nodeModelBadge(AC.makeNode('text', 0, 0, {
    text: 'recog', recog: true, genBy: { chan: 'doubao', model: 'x' }
  })), null);

  app.doc.add(dv);
  app.cmd.setMedia(dv, 'data:image/png;base64,AA==', 'file');
  assert.strictEqual(dv.genBy, undefined);
  assert.strictEqual(AC.nodeModelBadge(dv), null);
});

test('main/updater.cjs follows trusted 302 redirects via net.request and blocks untrusted redirect targets', async () => {
  const { EventEmitter } = require('events');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'santian-upd-redir-'));
  try {
    const payload = Buffer.from('MZ-dummy-installer-payload');
    const sha256 = 'sha256:' + require('crypto').createHash('sha256').update(payload).digest('hex');
    const apiRelease = JSON.stringify({
      tag_name: 'v1.0.5',
      body: '',
      published_at: '2026-12-01T00:00:00Z',
      html_url: 'https://github.com/santian666/SanTian-Canvas/releases/tag/v1.0.5',
      assets: [{
        name: 'SanTian-Canvas-1.0.5-Setup.exe',
        browser_download_url: 'https://github.com/santian666/SanTian-Canvas/releases/download/v1.0.5/SanTian-Canvas-1.0.5-Setup.exe',
        size: payload.length,
        digest: sha256
      }]
    });

    const mockNet = {
      request(opts) {
        const req = new EventEmitter();
        req.setHeader = () => {};
        req.end = () => {};
        req.abort = () => { req.aborted = true; };
        let followed = false;
        req.followRedirect = () => {
          followed = true;
          setImmediate(() => {
            const res = new EventEmitter();
            res.statusCode = 200;
            res.headers = { 'content-length': String(payload.length) };
            req.emit('response', res);
            setImmediate(() => {
              res.emit('data', payload);
              res.emit('end');
            });
          });
        };
        setImmediate(() => {
          if (opts.url.includes('api.github.com')) {
            const res = new EventEmitter();
            res.statusCode = 200;
            res.headers = { 'content-type': 'application/json' };
            req.emit('response', res);
            setImmediate(() => {
              res.emit('data', Buffer.from(apiRelease, 'utf8'));
              res.emit('end');
            });
          } else if (opts.url.includes('/evil-redirect')) {
            req.emit('redirect', 302, 'GET', 'https://evil.com/malware.exe');
            assert.strictEqual(followed, false);
            assert.strictEqual(req.aborted, true);
          } else {
            req.emit('redirect', 302, 'GET', 'https://release-assets.githubusercontent.com/github-production-release-asset/123/SanTian-Canvas-1.0.5-Setup.exe?token=abc');
          }
        });
        return req;
      }
    };

    const svc = updater.createUpdateService({
      app: { getVersion: () => '1.0.4', getPath: () => tmp, quit: () => {} },
      net: mockNet,
      config: null,
      getMainWindows: () => [],
      guards: { handleMain: () => {} }
    });

    const info = await svc.checkUpdate();
    assert.strictEqual(info.available, true);
    assert.strictEqual(info.latestVersion, 'v1.0.5');

    const dest = path.join(tmp, 'SanTian-Canvas-1.0.5-Setup.exe');
    await svc.downloadInstaller(info.downloadUrl, dest, info.assetSize, info.assetDigest);
    assert.deepStrictEqual(fs.readFileSync(dest), payload);

    let blockedErr = null;
    try {
      await svc.downloadInstaller('https://github.com/santian666/SanTian-Canvas/releases/download/v1.0.5/evil-redirect', path.join(tmp, 'evil.exe'), 0, '');
    } catch (e) {
      blockedErr = e;
    }
    assert.ok(blockedErr && /拒绝非官方 GitHub 域名/.test(blockedErr.message));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AC.nodeTaskInfo auto-detects task mode from upstream inputs and drives genWords / cancelLabel', () => {
  const { AC } = createBrowserSandbox(true);

  const txt = AC.makeNode('text', 0, 0, {});
  assert.strictEqual(AC.nodeTaskInfo(txt, []).label, '文生文');
  assert.strictEqual(AC.nodeTaskInfo(txt, []).running, '文本正在生成中');
  assert.strictEqual(AC.nodeTaskInfo(txt, [{ type: 'text' }]).label, '文本改写');
  assert.strictEqual(AC.nodeTaskInfo(txt, [{ type: 'image' }]).label, '图生文 · 反推');
  assert.strictEqual(AC.nodeTaskInfo(txt, [{ type: 'image' }]).running, '正在反推提示词');
  assert.strictEqual(AC.nodeTaskInfo(txt, [{ type: 'video' }]).label, '视频反推');
  assert.strictEqual(AC.nodeTaskInfo(txt, [{ type: 'video' }]).running, '正在反推视频提示词');

  const img = AC.makeNode('image', 0, 0, {});
  assert.strictEqual(AC.nodeTaskInfo(img, []).label, '文生图');
  assert.strictEqual(AC.nodeTaskInfo(img, [{ type: 'image' }]).label, '图生图');
  assert.strictEqual(AC.nodeTaskInfo(img, [{ type: 'image' }, { type: 'image' }]).label, '多图参考生图');
  assert.strictEqual(AC.nodeTaskInfo(img, [{ type: 'video' }]).label, '视频参考生图');

  const vid = AC.makeNode('video', 0, 0, {});
  assert.strictEqual(AC.nodeTaskInfo(vid, []).label, '文生视频');
  assert.strictEqual(AC.nodeTaskInfo(vid, [{ type: 'image' }]).label, '图生视频 · 首帧');
  assert.strictEqual(AC.nodeTaskInfo(vid, [{ type: 'image' }, { type: 'image' }]).label, '首尾帧生视频');
  assert.strictEqual(AC.nodeTaskInfo(vid, [{ type: 'image' }, { type: 'image' }, { type: 'image' }]).label, '多图参考生视频');
  assert.strictEqual(AC.nodeTaskInfo(vid, [{ type: 'video' }]).label, '视频参考生视频');

  assert.strictEqual(AC.genWords(txt, 0, ''), '文本正在生成中');
  txt._genRunning = '正在反推提示词';
  assert.strictEqual(AC.genWords(txt, 0, ''), '正在反推提示词');
  assert.strictEqual(AC.cancelLabel('', 'text'), '取消生成');
});

test('AC.edgeVis always keeps all edges visible and hit-testable even with empty selection', () => {
  const { AC } = createBrowserSandbox(true);
  const app = makeFakeApp(AC);

  const a = AC.makeNode('text', 0, 0, { w: 200, h: 120 });
  const b = AC.makeNode('image', 400, 0, { w: 200, h: 120 });
  const c = AC.makeNode('video', 800, 0, { w: 200, h: 120 });
  app.doc.add(a);
  app.doc.add(b);
  app.doc.add(c);
  const e1 = app.doc.addEdge(app.doc.makeEdge(a.id, b.id));
  const e2 = app.doc.addEdge(app.doc.makeEdge(b.id, c.id));

  app.selection.clear();
  app.selectedEdges = [];
  app.hotEdges = {};

  const vis = AC.edgeVis(app.doc, app.selection.ids, app.selectedEdges, app.hotEdges);
  assert.strictEqual(vis.length, 2);
  assert.strictEqual(vis[0].id, e1.id);
  assert.strictEqual(vis[1].id, e2.id);

  const path = AC.edgePath(a, b, null, null, e1);
  const mid = AC.pointOnBezier(path, 0.5);
  const sp = app.camera.toScreen(mid.x, mid.y);
  const hit = app.hit.edgeAt(sp);
  assert.ok(hit && hit.id === e1.id);
});

Promise.all(asyncTests.map(async (t) => {
  try {
    await t.promise;
    passed++;
    console.log('  PASS', t.name);
  } catch (err) {
    failed++;
    console.error('  FAIL', t.name, '\n   ', err && err.stack ? err.stack : err);
  }
})).then(() => {
  console.log(`\n[smoke] ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
});
