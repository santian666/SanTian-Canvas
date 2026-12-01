(function (AC) {
  'use strict';

  /**
   * 统一 AI 生成渠道注册表（Channel Adapter Registry）：
   * 为画布生成面板与编组批量派发提供标准化渠道元信息与能力访问入口，
   * 方便后续平顺扩展 DOLA / GPT / 本地 ComfyUI 等新渠道。
   */
  var registry = Object.create(null);
  var order = [];

  var Channels = {
    register: function (id, adapter) {
      var key = String(id || '').trim();
      if (!key || !adapter) return null;
      var entry = Object.assign({ id: key }, adapter);
      if (!registry[key]) order.push(key);
      registry[key] = entry;
      return entry;
    },

    get: function (id) {
      return registry[String(id || '')] || null;
    },

    byLabel: function (label) {
      var target = String(label || '');
      for (var i = 0; i < order.length; i++) {
        var item = registry[order[i]];
        if (item && item.label === target) return item.id;
      }
      return order[0] || 'doubao';
    },

    list: function () {
      return order.map(function (id) { return registry[id]; });
    },

    labels: function () {
      return order.map(function (id) { return registry[id].label; });
    },

    labelMap: function () {
      var map = {};
      for (var i = 0; i < order.length; i++) {
        var item = registry[order[i]];
        map[item.id] = item.label;
      }
      return map;
    },

    resolve: function (nameOrId) {
      var s = String(nameOrId || '');
      if (registry[s]) return registry[s];
      return registry[Channels.byLabel(s)] || null;
    }
  };

  Channels.register('doubao', {
    label: '豆包生成',
    kind: 'web',
    provider: 'doubao',
    supports: { image: true, video: true, text: true },
    adapter: function () { return AC.webGen || null; }
  });

  Channels.register('api', {
    label: 'API生成',
    kind: 'api',
    provider: 'api',
    supports: { image: true, video: true, text: true },
    adapter: function () { return AC.ai || null; }
  });

  Channels.register('muse', {
    label: 'Muse生成',
    kind: 'web',
    provider: 'muse',
    supports: { image: true, video: true, text: true },
    adapter: function () { return AC.museWeb || null; }
  });

  AC.Channels = Channels;
})(window.AC = window.AC || {});
