'use strict';

/* 明文入口：不再有加密块、不再有授权等待，直接进主进程。 */
(function 拒绝调试启动() {
  const fs = require('fs');
  const path = require('path');
  let 开发机 = false;
  try {
    开发机 = process.env.SANTIAN_DEV === '1' ||
      fs.existsSync(path.join(__dirname, 'tests', 'interaction.js'));
  } catch (e) { 开发机 = false; }
  if (开发机) return;
  let 判 = null;
  try { 判 = require('./bootGuard.cjs')({ argv: process.argv, execArgv: process.execArgv, env: process.env }); } catch (e) { return; }
  if (!判 || !判.拒) return;
  try {
    fs.appendFileSync(path.join(require('os').tmpdir(), 'ac-boot.log'),
      new Date().toISOString() + ' BOOT-DENY ' + 判.因 + '\n');
  } catch (e) { /* 日志写不了也要退 */ }
  try {
    require('electron').dialog.showErrorBox('SanTian Canvas 起不来',
      '这一份带着调试参数启动（' + 判.因 + '），已经拒绝启动。\n\n' +
      '如果你不是开发者：去掉启动参数里的 --inspect，或清掉环境变量 NODE_OPTIONS 里那几项，再打开。');
  } catch (e) { /* 连弹窗都没有也必须退 */ }
  process.exit(9);
})();

require('./main.cjs');
