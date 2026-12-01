'use strict';

/* 起动前的第一道闸（#398，2026-11-08）：把"拿真包挂调试器、从内存里读已经解密的源码"这条最省事的路关掉。
   实测过：`SanTian Canvas.exe --inspect=9229` 挂上去就能在 main 进程里读到那 33 份的明文。

   判据只认两类东西：命令行里的调试参数、NODE_OPTIONS 里的"注入类"参数。
   故意**不**认 ELECTRON_RUN_AS_NODE —— 那个由 Electron 原生引导层消费，我们的代码根本还没跑到；
   而且它给的只是"用 fs 跑任意 JS"，客户自己装一份 Node 就做得到，不是额外的泄露。

   这一份必须**明文**进包（boot.cjs 在解密任何东西之前就要 require 它），所以里面不许写任何秘密。
   只做一件事、不碰 fs / electron / process：自测能直接 require 它、喂假 argv 和假 env 验两档
   （真起一个带 --inspect 的进程太重，还会把那一趟自测带跑偏）。

   返回 { 拒: true, 因: '…' } 或 { 拒: false, 因: '' }。
   ⚠ 2026-11-08 实测：`electron.exe . --inspect=9229` 里那条参数落在 **process.argv**（`execArgv` 是空的），
      打包后的 SanTian Canvas.exe 一样 —— 所以两份都要扫。只扫 execArgv 的话这道闸在真包里等于没装（我第一版就栽在这）。 */
module.exports = function 该拒吗(o) {
  o = o || {};
  var 两份 = [].concat(o.argv || [], o.execArgv || []);
  var env = o.env || {};
  var 坏参数 = ['--inspect', '--inspect-brk', '--inspect-port', '--remote-debugging-port', '--remote-debugging-pipe'];
  var 坏注入 = ['--require', '--import', '--experimental-loader'];
  var 因 = '';
  var i, j, a;
  for (i = 0; i < 两份.length && !因; i++) {
    a = String(两份[i] == null ? '' : 两份[i]);
    if (a.indexOf('=') < 0 && a.indexOf('/') >= 0) continue;   /* 纯路径（exe 自己、app 目录）不当参数看 */
    for (j = 0; j < 坏参数.length; j++) {
      if (a === 坏参数[j] || a.indexOf(坏参数[j] + '=') === 0) { 因 = '命令行带了 ' + 坏参数[j]; break; }
    }
  }
  if (!因) {
    var 词 = String(env.NODE_OPTIONS == null ? '' : env.NODE_OPTIONS).split(/\s+/);
    for (i = 0; i < 词.length && !因; i++) {
      a = 词[i];
      if (!a) continue;
      for (j = 0; j < 坏参数.length; j++) {
        if (a === 坏参数[j] || a.indexOf(坏参数[j] + '=') === 0) { 因 = 'NODE_OPTIONS 里有 ' + 坏参数[j]; break; }
      }
      if (因) break;
      for (j = 0; j < 坏注入.length; j++) {
        if (a === 坏注入[j] || a.indexOf(坏注入[j] + '=') === 0) { 因 = 'NODE_OPTIONS 里有 ' + 坏注入[j]; break; }
      }
    }
  }
  return { 拒: !!因, 因: 因 };
};
