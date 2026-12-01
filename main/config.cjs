'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');

const APP_NAME = 'SanTian Canvas';
const DOUBAO_HOST = 'https://www.doubao.com';
const BOOT_AT = Date.now();

function initConfig(electronApp, nativeImage, rootDir) {
  const IS_DEV = (function () {
    try {
      return process.env.SANTIAN_DEV === '1' ||
        fs.existsSync(path.join(rootDir, 'tests', 'interaction.js'));
    } catch (e) {
      return false;
    }
  })();

  const LEGACY_DATA_DIR = path.join(electronApp.getPath('appData'), 'wuxian-huabu');
  const START_DATA_DIR = electronApp.getPath('userData');
  try {
    electronApp.setName(APP_NAME);
    const keepDir = path.resolve(START_DATA_DIR).toLowerCase() !== path.resolve(LEGACY_DATA_DIR).toLowerCase()
      ? START_DATA_DIR : LEGACY_DATA_DIR;
    electronApp.setPath('userData', keepDir);
    electronApp.setPath('sessionData', keepDir);
  } catch (e) { /* 显示名/目录设置失败不能阻止启动 */ }

  const BOOT_LOG = path.join(os.tmpdir(), 'ac-boot.log');
  function boot(msg) {
    try {
      if (fs.existsSync(BOOT_LOG) && fs.statSync(BOOT_LOG).size > 256 * 1024) {
        const keep = fs.readFileSync(BOOT_LOG, 'utf8').split('\n').slice(-200).join('\n');
        fs.writeFileSync(BOOT_LOG, keep);
      }
      fs.appendFileSync(BOOT_LOG, new Date().toISOString() + ' ' + msg + '\n');
    } catch (e) { void e; }
  }

  let APP_ICON = null;
  try {
    const iconFile = path.join(rootDir, 'assets', 'icon.png');
    APP_ICON = nativeImage.createFromPath(iconFile);
    if (APP_ICON.isEmpty()) APP_ICON = null;
  } catch (e) {
    boot('ICON 读不到 ' + String((e && e.message) || e));
  }

  const MAIN_BT = [
    { n: '进程起点', t: Math.round(Date.now() - process.uptime() * 1000) },
    { n: '主进程脚本', t: Date.now() }
  ];
  function mmark(n) { MAIN_BT.push({ n, t: Date.now() }); }

  const RECIPE_FILE = path.join(electronApp.getPath('userData'), 'ac-recipe.json');
  function readRecipeFile() {
    try {
      const j = JSON.parse(fs.readFileSync(RECIPE_FILE, 'utf8'));
      return (j && j.数据) ? j : null;
    } catch (e) {
      return null;
    }
  }

  function newestUnder(dir, depth) {
    let out = 0, es = [];
    try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
    for (const en of es) {
      const p = path.join(dir, en.name);
      if (en.isDirectory()) {
        if (depth > 0) out = Math.max(out, newestUnder(p, depth - 1));
        continue;
      }
      if (!/\.(js|cjs|mjs|html|css)$/.test(en.name)) continue;
      try {
        const m = fs.statSync(p).mtimeMs;
        if (m > out) out = m;
      } catch (e) { void e; }
    }
    return out;
  }

  function srcNewestMs() {
    let m = Math.max(
      newestUnder(path.join(rootDir, 'src'), 3),
      newestUnder(path.join(rootDir, 'main'), 2),
      newestUnder(path.join(rootDir, 'styles'), 2)
    );
    for (const f of ['index.html', 'main.cjs', 'preload.cjs']) {
      try { m = Math.max(m, fs.statSync(path.join(rootDir, f)).mtimeMs); } catch (e) { void e; }
    }
    return m;
  }

  function logBoot(r) {
    if (!r || !r.homeFirstFrame) return r;
    const t0 = Math.min(MAIN_BT[0].t, r.origin || MAIN_BT[0].t);
    const line = 'BOOT 项目主页 ' + r.homeFirstFrame + 'ms ｜ 页面跑第一行 JS 之前 ' +
      (r.preDoc == null ? '?' : r.preDoc) + 'ms ｜ 主进程 ' +
      MAIN_BT.map((x) => x.n + '=' + (x.t - t0) + 'ms').join(' → ') +
      ' ｜ 步骤 ' + (r.steps || '') +
      (r.longTasks && r.longTasks.length ? ' ｜ 长任务 ' + r.longTasks.join(',') : '');
    boot((r.homeFirstFrame > 1200 || r.ms > 4000 ? '★慢 ' : '') + line);
    return r;
  }

  return {
    APP_NAME,
    DOUBAO_HOST,
    BOOT_AT,
    IS_DEV,
    ROOT_DIR: rootDir,
    APP_ICON,
    BOOT_LOG,
    boot,
    mmark,
    readRecipeFile,
    srcNewestMs,
    logBoot
  };
}

module.exports = {
  APP_NAME,
  DOUBAO_HOST,
  initConfig
};
