/**
 * update.js —— 检查新版本
 *
 * 走 GitHub Releases 的公开接口（无需登录、无需密钥）取最新 tag，
 * 与页面里的当前版本比对；有新版本就提示，并给一个下载入口。
 *
 * 三条自我约束（工具本身承诺「数据不出本机」）：
 *   1. 只在用户点「检查更新」时才发请求，绝不后台偷偷联网；
 *   2. 请求只带仓库坐标，不带任何本机信息、文件名或文档内容；
 *   3. 拿不到结果就安静降级，不打扰用户。
 */
(function (global) {
  'use strict';

  var OWNER = 'cpufreestyle';
  var REPO = 'Doc-Internal-Word-Remover';
  var API = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/releases/latest';
  var RELEASE_PAGE = 'https://github.com/' + OWNER + '/' + REPO + '/releases/latest';
  var TIMEOUT_MS = 8000;

  function $(id) { return document.getElementById(id); }

  /** 页面里的当前版本：发布时由 release.yml 注入 __DWR_VERSION__ */
  function currentVersion() {
    var meta = document.querySelector('meta[name="dwr-version"]');
    var raw = meta && meta.content ? String(meta.content).trim() : '';
    if (!raw || raw.indexOf('__DWR_VERSION__') >= 0) return '';
    return raw.replace(/^v/, '');
  }

  /** 把 "4.98.5" / "v4.98.5" 拆成 [4, 98, 5]，非数字段当 0 */
  function parseVersion(text) {
    var parts = String(text || '').replace(/^v/, '').split('.');
    var out = [];
    for (var i = 0; i < 3; i++) {
      var n = parseInt(parts[i], 10);
      out.push(isFinite(n) && n >= 0 ? n : 0);
    }
    return out;
  }

  /** a 比 b 新返回 true（相等或更旧返回 false） */
  function isNewer(candidate, current) {
    var a = parseVersion(candidate);
    var b = parseVersion(current);
    for (var i = 0; i < 3; i++) {
      if (a[i] > b[i]) return true;
      if (a[i] < b[i]) return false;
    }
    return false;
  }

  function fetchLatest() {
    if (typeof global.fetch !== 'function') return Promise.reject(new Error('no-fetch'));
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, TIMEOUT_MS) : null;
    var options = { headers: { Accept: 'application/vnd.github+json' } };
    if (controller) options.signal = controller.signal;
    return global.fetch(API, options).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function bind() {
    var btn = $('checkUpdateBtn');
    var updateBtn = $('updateBtn');
    if (!btn) return;

    btn.addEventListener('click', function () {
      var current = currentVersion();
      if (!current) {
        log('未标注版本号，跳过检查更新。', 'info');
        return;
      }
      var original = btn.textContent;
      btn.disabled = true;
      btn.textContent = '检查中…';
      fetchLatest().then(function (data) {
        var tag = data && data.tag_name ? String(data.tag_name) : '';
        var latest = tag.replace(/^v/, '');
        if (!latest) {
          log('未获取到最新版本信息。', 'info');
          return;
        }
        if (isNewer(latest, current)) {
          var url = (data && data.html_url) ? data.html_url : RELEASE_PAGE;
          if (updateBtn) {
            updateBtn.hidden = false;
            updateBtn.setAttribute('data-tip', '发现新版本 ' + latest + '，点击打开下载页面');
            updateBtn.onclick = function () { global.open(url, '_blank', 'noopener'); };
          }
          log('发现新版本 v' + latest + '（当前 v' + current + '），可点「立即更新」下载。', 'ok');
        } else {
          log('已是最新版本 v' + current + '。', 'ok');
        }
      }).catch(function () {
        log('检查更新失败：连不上 GitHub（不影响使用，可稍后再试）。', 'info');
      }).then(function () {
        btn.disabled = false;
        btn.textContent = original;
      });
    });
  }

  global.DWRUpdate = {
    bind: bind,
    currentVersion: currentVersion,
    isNewer: isNewer,
    parseVersion: parseVersion
  };
})(window);
