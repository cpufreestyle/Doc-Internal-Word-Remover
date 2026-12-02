/**
 * pay.js —— 支付宝 Vibe Pay 前端入口（可选功能）
 *
 * 只在本地支付服务可用时展示“支持开发者”入口；
 * file:// 或未配置密钥时保持隐藏，不影响工具主流程。
 */
(function (global) {
  'use strict';

  var PRO_KEY = 'dwr.pro';
  var ORDER_KEY = 'dwr.pay.order';

  function el(id) { return document.getElementById(id); }

  function isPro() {
    try { return localStorage.getItem(PRO_KEY) === '1'; } catch (e) { return false; }
  }

  function currentOrder() {
    try { return localStorage.getItem(ORDER_KEY) || ''; } catch (e) { return ''; }
  }

  function saveOrder(order) {
    try { localStorage.setItem(ORDER_KEY, order); } catch (e) {}
  }

  // 本机运行：网页与支付服务常在不同端口（8080 / 自定义），走绝对地址。
  // 公网部署：网页与支付服务同源（反向代理把 /api、/pay 转给支付服务），
  // 此时用相对路径即可，不必为跨域放宽 CSP 的 connect-src。
  function isPublicHost() {
    var host = (global.location && global.location.hostname) || '';
    var proto = (global.location && global.location.protocol) || '';
    if (proto !== 'http:' && proto !== 'https:') return false;
    return host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]';
  }

  function payApi(path) {
    if (isPublicHost()) return path;
    var port = Number(localStorage.getItem('dwr.payPort') || 8080);
    return 'http://127.0.0.1:' + port + path;
  }

  function stateText() {
    return el('payStateText');
  }

  function setState(text, type) {
    var node = stateText();
    if (!node) return;
    node.textContent = text || '';
    node.className = 'pay-state' + (type ? ' ' + type : '');
  }

  async function checkStatus() {
    try {
      var response = await fetch(payApi('/api/status'), { cache: 'no-store' });
      if (!response.ok) throw new Error('bad status');
      var data = await response.json();
      if (!data.configured) {
        setState('支付服务未配置密钥，暂不收款。', 'warn');
        return;
      }
      setState('支付已就绪 · ¥' + data.amount + (data.sandbox ? ' · 沙箱环境' : ''), 'ready');
    } catch (e) {
      setState(isPublicHost()
        ? '演示站未接入支付服务，请到仓库克隆后本地运行。'
        : '未检测到本地支付服务。', 'warn');
    }
  }

  async function checkOrder(order) {
    if (!order) order = currentOrder();
    if (!/^DWR[A-Z0-9]+$/.test(order || '')) return false;
    try {
      var response = await fetch(payApi('/api/query?order=') + encodeURIComponent(order), { cache: 'no-store' });
      if (!response.ok) return false;
      var data = await response.json();
      if (data.state === 'PAID') {
        try { localStorage.setItem(PRO_KEY, '1'); } catch (e) {}
        setState('感谢支持！专业版已在本机解锁。', 'ok');
        return true;
      }
      if (data.state === 'PENDING_PAYMENT') {
        setState('订单已创建，等待支付…', 'info');
      } else if (data.state === 'CLOSED') {
        setState('订单已关闭，未完成支付。可重新发起支付。', 'warn');
      } else {
        setState('尚未收到支付结果，可稍后点击“检查支付状态”。', 'info');
      }
      return false;
    } catch (e) {
      setState('查询支付状态失败，请稍后重试。', 'warn');
      return false;
    }
  }

  function bind() {
    var entry = el('supportBtn');
    var card = el('supportCard');
    var closeBtn = el('supportCloseBtn');
    var payBtn = el('payNowBtn');
    var checkBtn = el('payCheckBtn');
    var portInput = el('payPortInput');

    if (!entry || !card) return;
    entry.hidden = false;
    if (isPro()) entry.textContent = '已支持';

    // 公网部署时支付服务与网页同源，端口由反向代理决定，这里没有端口可填。
    if (isPublicHost()) {
      var portLabel = el('payPortLabel');
      if (portLabel) portLabel.hidden = true;
      if (portInput) portInput.hidden = true;
    }

    entry.addEventListener('click', function () {
      card.hidden = false;
      if (isPro()) {
        setState('感谢支持！专业版已在本机解锁。', 'ok');
      } else {
        checkStatus();
      }
    });

    if (closeBtn) closeBtn.addEventListener('click', function () { card.hidden = true; });

    if (portInput) portInput.addEventListener('change', function () {
      var value = parseInt(portInput.value, 10) || 8080;
      if (value >= 1024 && value <= 65535) {
        try { localStorage.setItem('dwr.payPort', String(value)); } catch (e) {}
        checkStatus();
      }
    });

    if (payBtn) payBtn.addEventListener('click', async function () {
      var win = window.open('', '_blank');
      if (!win) {
        setState('浏览器拦截了新窗口，请允许弹出窗口后重试。', 'warn');
        return;
      }
      try {
        var response = await fetch(payApi('/api/pay'), { method: 'POST', cache: 'no-store' });
        if (!response.ok) {
          var error = await response.json().catch(function () { return {}; });
          win.close();
          setState(error.message || '支付服务不可用，请先配置密钥。', 'warn');
          return;
        }
        var data = await response.json();
        if (!data.order || !data.paymentHtml) {
          win.close();
          setState('支付服务返回异常，请稍后重试。', 'warn');
          return;
        }
        saveOrder(data.order);
        win.document.open();
        win.document.write(data.paymentHtml);
        win.document.close();
        setState('已打开支付宝收银台。支付完成后回到这里检查状态。', 'info');
      } catch (e) {
        win.close();
        setState('无法连接本地支付服务，请确认已启动。', 'warn');
      }
    });

    if (checkBtn) checkBtn.addEventListener('click', async function () { await checkOrder(); });
  }

  global.DWRPay = {
    isPro: isPro,
    checkOrder: checkOrder,
    init: bind
  };
})(window);
