/**
 * pay.js —— 支付宝收款前端入口（可选功能）
 *
 * 只在本地支付服务可用时展示“支持开发者”入口；
 * file:// 或未配置密钥时保持隐藏，不影响工具主流程。
 *
 * 支持两种本地服务，按顺序探测：
 *   1. 权益服务 entitlement-server（爱猹收，端口 8090）：/api/status、/api/access、/api/purchase
 *   2. 收款服务 pay-server（即刻收直连，端口 8080）：/api/status、/api/pay、/api/query
 * 两条链路返回的字段名不同，这里按各自契约分别处理。
 */
(function (global) {
  'use strict';

  var PRO_KEY = 'dwr.pro';
  var ORDER_KEY = 'dwr.pay.order';
  var ENTITLEMENT_PORT_KEY = 'dwr.entitlementPort';
  var backend = null;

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

  function entitlementApi(path) {
    if (isPublicHost()) return path;
    var port = Number(localStorage.getItem(ENTITLEMENT_PORT_KEY) || 8090);
    return 'http://127.0.0.1:' + port + path;
  }

  async function fetchJson(url, options) {
    var response = await fetch(url, options || { cache: 'no-store' });
    var data = await response.json().catch(function () { return {}; });
    return { ok: response.ok, status: response.status, data: data };
  }

  // 探测本地可用的收款后端：先权益服务，再收款服务。
  async function detectBackend() {
    if (backend) return backend;
    try {
      var ent = await fetchJson(entitlementApi('/api/status'));
      if (ent.ok && ent.data && ent.data.configured) {
        backend = { kind: 'entitlement' };
        return backend;
      }
    } catch (e) {}
    try {
      var pay = await fetchJson(payApi('/api/status'));
      if (pay.ok && pay.data && pay.data.configured) {
        backend = { kind: 'payserver' };
        return backend;
      }
    } catch (e) {}
    return null;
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
      var found = await detectBackend();
      if (!found) {
        setState(isPublicHost()
          ? '演示站未接入支付服务，请到仓库克隆后本地运行。'
          : '未检测到本地支付服务。', 'warn');
        return;
      }
      if (found.kind === 'entitlement') {
        setState('支付已就绪 · 支付宝 Vibe Pay', 'ready');
      } else {
        setState('支付已就绪' + (found.sandbox ? ' · 沙箱环境' : ''), 'ready');
      }
    } catch (e) {
      setState(isPublicHost()
        ? '演示站未接入支付服务，请到仓库克隆后本地运行。'
        : '未检测到本地支付服务。', 'warn');
    }
  }

  // 权益服务直接给出访问决策；收款服务按订单号查支付结果。
  async function queryEntitlement() {
    var result = await fetchJson(entitlementApi('/api/access'));
    if (!result.ok) return { access: 'UNKNOWN' };
    return result.data;
  }

  async function checkOrder(order) {
    try {
      var found = await detectBackend();
      if (!found) return false;
      var data;
      if (found.kind === 'entitlement') {
        data = await queryEntitlement();
        if (data.access === 'granted') {
          try { localStorage.setItem(PRO_KEY, '1'); } catch (e) {}
          setState('感谢支持！专业版已在本机解锁。', 'ok');
          return true;
        }
        if (data.access === 'purchase_required') {
          setState('尚未购买，可点击“支付宝支付”完成购买。', 'info');
        } else if (data.access === 'DENY') {
          setState('当前无法购买，请稍后再试。', 'warn');
        } else {
          setState('尚未收到支付结果，可稍后点击“检查支付状态”。', 'info');
        }
        return false;
      }

      order = order || currentOrder();
      if (!/^DWR[A-Z0-9]+$/.test(order || '')) return false;
      var response = await fetch(payApi('/api/query?order=') + encodeURIComponent(order), { cache: 'no-store' });
      if (!response.ok) return false;
      data = await response.json();
      if (data.state === 'PAID') {
        try { localStorage.setItem(PRO_KEY, '1'); } catch (e) {}
        setState('感谢支持！专业版已在本机解锁。', 'ok');
        return true;
      }
      if (data.state === 'PENDING_PAYMENT') {
        setState('订单已创建，等待支付…', 'info');
      } else if (data.state === 'EXPIRED') {
        setState('购买入口已过期，未完成支付。可重新发起支付。', 'warn');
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
        // 权益服务（爱猹收）默认 8090，收款服务（即刻收直连）默认 8080。
        // 端口改成非默认值时，两个服务都按同一端口探测，便于只跑一个服务的用户。
        try {
          localStorage.setItem(ENTITLEMENT_PORT_KEY, value === 8080 ? '8090' : String(value));
        } catch (e) {}
        backend = null;
        checkStatus();
      }
    });

    if (payBtn) payBtn.addEventListener('click', async function () {
      try {
        var found = await detectBackend();
        if (!found) {
          setState('未检测到本地支付服务，请先启动。', 'warn');
          return;
        }

        if (found.kind === 'entitlement') {
          var purchase = await fetchJson(entitlementApi('/api/purchase'));
          if (!purchase.ok || !purchase.data.purchaseUrl) {
            var access = await queryEntitlement();
            if (access.access === 'granted') {
              try { localStorage.setItem(PRO_KEY, '1'); } catch (e) {}
              setState('感谢支持！专业版已在本机解锁。', 'ok');
            } else {
              setState('暂时没有可用的购买入口，请稍后重试。', 'warn');
            }
            return;
          }
          window.location.href = purchase.data.purchaseUrl;
          setState('已跳转到支付宝购买页。支付完成后回到这里检查状态。', 'info');
          return;
        }

        // 即刻收直连返回的是购买链接（alipays:// 深链），不是收银台 HTML 表单。
        var response = await fetch(payApi('/api/pay'), { method: 'POST', cache: 'no-store' });
        if (!response.ok) {
          var error = await response.json().catch(function () { return {}; });
          setState(error.message || '支付服务不可用，请先配置密钥。', 'warn');
          return;
        }
        var data = await response.json();
        if (!data.order || !data.purchaseUrl) {
          setState('支付服务返回异常，请稍后重试。', 'warn');
          return;
        }
        saveOrder(data.order);
        window.location.href = data.purchaseUrl;
        setState('已跳转到支付宝购买页。支付完成后回到这里检查状态。', 'info');
      } catch (e) {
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
