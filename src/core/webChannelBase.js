(function (AC) {
  'use strict';

  /**
   * 网页自动化渠道公共底座：
   * 1) buildInjectScript(parts, fn, args, opt): 把页面助手 PARTS、步骤函数 fn 与参数打包为可注入 JS；
   * 2) evalPartIsolated(parts, name, args): 在仅含 PARTS 绑定的干净作用域内执行助手函数（自测隔离防线）；
   * 3) getDesktop(): 统一获取 desktop 桥。
   */
  AC.WebChannelBase = {
    getDesktop: function () {
      return (AC.desktopApi && AC.desktopApi()) || window.desktop || null;
    },

    buildInjectScript: function (parts, fn, args, opt) {
      var list = Array.isArray(args) ? args.slice() : (args === undefined ? [] : [args]);
      if (opt && typeof opt.injectRecipe === 'function') {
        var first = list[0];
        if (first === undefined) first = {};
        if (first && typeof first === 'object' && !Array.isArray(first) && !first.配方) {
          var copy = {};
          for (var k2 in first) {
            if (Object.prototype.hasOwnProperty.call(first, k2)) copy[k2] = first[k2];
          }
          copy.配方 = opt.injectRecipe();
          list[0] = copy;
        } else if (list.length === 0) {
          list.push(first);
        }
      }
      var pre = '';
      var map = parts || {};
      for (var k in map) {
        if (Object.prototype.hasOwnProperty.call(map, k)) {
          pre += 'var ' + k + '=' + map[k].toString() + ';';
        }
      }
      var serialized = [];
      for (var i = 0; i < list.length; i++) {
        serialized.push(list[i] === undefined ? 'undefined' : JSON.stringify(list[i]));
      }
      return '(function(){' + pre + 'return (' + fn.toString() + ')(' + serialized.join(', ') + ');})()';
    },

    evalPartIsolated: function (parts, name, args) {
      var pre = '';
      var map = parts || {};
      for (var k in map) {
        if (Object.prototype.hasOwnProperty.call(map, k)) {
          pre += 'var ' + k + '=' + map[k].toString() + ';';
        }
      }
      /* eslint-disable no-new-func */
      return new Function(pre + 'return (' + name + ').apply(null, arguments);').apply(null, args || []);
    }
  };
})(window.AC = window.AC || {});
