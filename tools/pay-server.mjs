#!/usr/bin/env node
/**
 * pay-server.mjs —— 支付宝 AI 网页应用收款服务（可选组件）
 *
 *   POST /api/pay              alipay.trade.page.pay，返回 { order, paymentHtml }
 *   GET  /api/query?order=     alipay.trade.query，服务端确认支付结果
 *   POST /api/notify           异步通知：验签、字段校验、幂等，返回 success / fail
 *   GET  /pay/return           同步回跳结果页（只展示，结果以服务端查询为准）
 *   POST /api/refund           alipay.trade.refund（管理接口）
 *   POST /api/refund/query     alipay.trade.fastpay.refund.query（管理接口）
 *   POST /api/close            alipay.trade.close（管理接口）
 *   GET  /api/status           服务状态
 *
 * 配置来源：
 *   默认读取项目根 .alipay-sandbox.json（沙箱）；设置 AIPAY_ENV=production 后改读 .env / 环境变量。
 *   两个文件都已在 .gitignore 中，密钥不会写进日志或接口响应。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AlipaySdk } from 'alipay-sdk';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX_GATEWAY = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';
const PRODUCTION_GATEWAY = 'https://openapi.alipay.com/gateway.do';
const ORDER_PATTERN = /^DWR[A-Z0-9]{10,40}$/;
const REQUEST_NO_PATTERN = /^R[A-Z0-9]{10,60}$/;
const MAX_BODY = 64 * 1024;
// 订单有效期：传给支付宝 timeout_express；买家一直没进收银台（支付宝侧查不到交易）的订单，
// 超过有效期再加 5 分钟宽限后在本地关闭，避免永远停在 PENDING_PAYMENT。
const ORDER_TIMEOUT_MIN = 30;
const LOCAL_EXPIRE_MS = (ORDER_TIMEOUT_MIN + 5) * 60 * 1000;

function readEnvFile() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

function readSandboxFile() {
  const sandboxPath = path.join(root, '.alipay-sandbox.json');
  if (!fs.existsSync(sandboxPath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(sandboxPath, 'utf8'));
    const app = Array.isArray(data.appIds) ? data.appIds[0] : null;
    if (!app || !app.appId || !app.appPrivatePkcsKey || !app.alipayPublicKey) return null;
    return {
      appId: String(app.appId),
      privateKey: String(app.appPrivatePkcsKey),
      alipayPublicKey: String(app.alipayPublicKey),
      sellerId: String(app.pid || ''),
      sellerEmail: ''
    };
  } catch {
    return null;
  }
}

const envFile = readEnvFile();
const env = (name, fallback = '') => String(process.env[name] ?? envFile[name] ?? fallback).trim();
const wantProduction = env('AIPAY_ENV').toLowerCase() === 'production';
const sandboxApp = wantProduction ? null : readSandboxFile();
const port = Number(env('PAY_PORT', '8080')) || 8080;
const publicBase = (env('PAY_PUBLIC_BASE') || `http://127.0.0.1:${port}`).replace(/\/$/, '');

const config = sandboxApp
  ? { mode: 'sandbox', ...sandboxApp, gateway: SANDBOX_GATEWAY }
  : {
      mode: 'production',
      appId: env('AIPAY_APP_ID'),
      privateKey: env('AIPAY_PRIVATE_PKCS_KEY'),
      alipayPublicKey: env('AIPAY_ALIPAY_PUBLIC_KEY'),
      sellerId: env('AIPAY_SELLER_ID'),
      sellerEmail: env('AIPAY_SELLER_EMAIL'),
      gateway: env('AIPAY_GATEWAY', PRODUCTION_GATEWAY).replace(/\?.*$/, '')
    };
Object.assign(config, {
  port,
  // 公网部署时把绑定地址改成 0.0.0.0；默认仍只听回环，避免把收款接口直接暴露到公网。
  bind: env('PAY_BIND', '127.0.0.1'),
  subject: env('PAY_SUBJECT', '文档敏感词批量清除工具 · 支持开发者'),
  amount: normalizeAmount(env('PAY_AMOUNT', '9.90')),
  notifyUrl: env('PAY_NOTIFY_URL'),
  returnUrl: env('PAY_RETURN_URL') || `${publicBase}/pay/return`,
  adminToken: env('PAY_ADMIN_TOKEN')
});

function normalizeAmount(value) {
  const match = String(value ?? '').trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return `${BigInt(match[1])}.${(match[2] || '').padEnd(2, '0')}`;
}

function toCents(value) {
  const amount = normalizeAmount(value);
  if (amount === null) return null;
  const [yuan, fen] = amount.split('.');
  return BigInt(yuan) * 100n + BigInt(fen);
}

function fromCents(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function configured() {
  return !!(config.appId && config.privateKey && config.alipayPublicKey && config.amount);
}

function detectKeyType(key) {
  const body = String(key).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  for (const [type, label] of [['PKCS8', 'PRIVATE KEY'], ['PKCS1', 'RSA PRIVATE KEY']]) {
    try {
      crypto.createPrivateKey(`-----BEGIN ${label}-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END ${label}-----`);
      return type;
    } catch {}
  }
  return 'PKCS1';
}

let sdk = null;
let sdkError = '';
if (configured()) {
  try {
    sdk = new AlipaySdk({
      appId: config.appId,
      privateKey: config.privateKey,
      alipayPublicKey: config.alipayPublicKey,
      gateway: config.gateway,
      signType: 'RSA2',
      keyType: detectKeyType(config.privateKey),
      camelcase: false
    });
  } catch (error) {
    sdkError = error && error.name ? error.name : 'sdk_init_failed';
  }
}

const dataDir = env('PAY_DATA_DIR') ? path.resolve(env('PAY_DATA_DIR')) : path.join(root, '.pay-data');
const storePath = path.join(dataDir, `orders-${config.mode}.json`);

function loadStore() {
  try {
    const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    return { orders: saved.orders || {}, notifyIds: saved.notifyIds || {} };
  } catch {
    return { orders: {}, notifyIds: {} };
  }
}

const store = loadStore();

function saveStore() {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${storePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, storePath);
}

function newOrderNo() {
  const stamp = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `DWR${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}` +
    `${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}` +
    crypto.randomBytes(4).toString('hex').toUpperCase();
}

function markPaid(order, tradeNo, source) {
  if (order.status === 'PAID') return;
  order.status = 'PAID';
  order.tradeNo = tradeNo || order.tradeNo || '';
  order.paidAt = new Date().toISOString();
  order.paidBy = source;
  saveStore();
  console.log(`[pay] 订单已确认支付 order=${order.outTradeNo} via=${source}`);
}

const TRADE_STATE = {
  TRADE_SUCCESS: 'PAID',
  TRADE_FINISHED: 'PAID',
  WAIT_BUYER_PAY: 'PENDING_PAYMENT',
  TRADE_CLOSED: 'CLOSED'
};

async function queryTrade(order) {
  const result = await sdk.exec('alipay.trade.query', {
    bizContent: { out_trade_no: order.outTradeNo }
  }, { validateSign: true });
  if (result.code !== '10000') {
    const expired = Date.now() - Date.parse(order.createdAt) > LOCAL_EXPIRE_MS;
    if (result.sub_code === 'ACQ.TRADE_NOT_EXIST' && order.status === 'PENDING_PAYMENT' && expired) {
      order.status = 'CLOSED';
      order.closedBy = 'local_expire';
      saveStore();
    }
    return { state: order.status, tradeStatus: '', code: result.code, subCode: result.sub_code || '' };
  }
  if (result.out_trade_no !== order.outTradeNo || normalizeAmount(result.total_amount) !== order.amount) {
    console.warn(`[pay] 查单结果与本地订单不一致 order=${order.outTradeNo}`);
    return { state: 'UNKNOWN', tradeStatus: result.trade_status || '', code: result.code, subCode: 'LOCAL_MISMATCH' };
  }
  const state = TRADE_STATE[result.trade_status] || 'UNKNOWN';
  if (state === 'PAID') {
    markPaid(order, result.trade_no, 'query');
  } else if (state === 'CLOSED' && order.status === 'PENDING_PAYMENT') {
    order.status = 'CLOSED';
    saveStore();
  }
  return {
    state: order.status === 'PAID' ? 'PAID' : state,
    tradeStatus: result.trade_status || '',
    code: result.code,
    subCode: ''
  };
}

async function reconcilePending() {
  if (!sdk) return;
  const cutoff = Date.now() - 2 * 24 * 3600 * 1000;
  for (const order of Object.values(store.orders)) {
    if (order.status !== 'PENDING_PAYMENT') continue;
    if (Date.parse(order.createdAt) < cutoff) continue;
    try {
      await queryTrade(order);
    } catch {
      console.warn(`[pay] 后台补偿查单失败，稍后重试 order=${order.outTradeNo}`);
    }
  }
}

function refundedCents(order, exceptRequestNo = '') {
  let total = 0n;
  for (const [requestNo, refund] of Object.entries(order.refunds || {})) {
    if (requestNo === exceptRequestNo || refund.status === 'FAILED') continue;
    total += toCents(refund.amount) || 0n;
  }
  return total;
}

async function refundTrade(order, form) {
  order.refunds = order.refunds || {};
  let requestNo = String(form.out_request_no || '').trim();
  let refund;
  if (requestNo) {
    if (!REQUEST_NO_PATTERN.test(requestNo) || !order.refunds[requestNo]) {
      return { status: 400, body: { error: 'unknown_out_request_no' } };
    }
    refund = order.refunds[requestNo];
    if (refund.status === 'SUCCESS' || refund.status === 'FAILED') {
      return { status: 200, body: { order: order.outTradeNo, out_request_no: requestNo, refund_status: refund.status } };
    }
  } else {
    const amount = normalizeAmount(form.amount || order.amount);
    if (amount === null || toCents(amount) <= 0n) return { status: 400, body: { error: 'invalid_amount' } };
    if (refundedCents(order) + toCents(amount) > toCents(order.amount)) {
      return { status: 400, body: { error: 'refund_exceeds_paid_amount' } };
    }
    requestNo = `R${order.outTradeNo.slice(3)}${String(Object.keys(order.refunds).length + 1).padStart(2, '0')}`;
    refund = {
      amount,
      reason: String(form.reason || '用户申请退款').slice(0, 80),
      status: 'PROCESSING',
      createdAt: new Date().toISOString()
    };
    order.refunds[requestNo] = refund;
    saveStore();
  }

  try {
    const result = await sdk.exec('alipay.trade.refund', {
      bizContent: {
        out_trade_no: order.outTradeNo,
        refund_amount: refund.amount,
        refund_reason: refund.reason,
        out_request_no: requestNo
      }
    }, { validateSign: true });
    if (result.code === '10000') {
      refund.status = result.fund_change === 'Y' ? 'SUCCESS' : 'PROCESSING';
    } else if (result.code === '20000') {
      refund.status = 'PROCESSING';
    } else {
      refund.status = 'FAILED';
      refund.subCode = result.sub_code || '';
    }
  } catch {
    refund.status = 'PROCESSING';
  }
  saveStore();
  return {
    status: 200,
    body: {
      order: order.outTradeNo,
      out_request_no: requestNo,
      refund_amount: refund.amount,
      refund_status: refund.status,
      sub_code: refund.subCode || '',
      hint: refund.status === 'PROCESSING' ? '结果待确认：10 秒后用同一 out_request_no 调用 /api/refund/query' : ''
    }
  };
}

async function queryRefund(order, requestNo) {
  const refund = (order.refunds || {})[requestNo];
  if (!refund) return { status: 404, body: { error: 'refund_not_found' } };
  const result = await sdk.exec('alipay.trade.fastpay.refund.query', {
    bizContent: { out_trade_no: order.outTradeNo, out_request_no: requestNo }
  }, { validateSign: true });
  if (result.code === '10000' && result.refund_status === 'REFUND_SUCCESS') {
    refund.status = 'SUCCESS';
    saveStore();
  }
  return {
    status: 200,
    body: {
      order: order.outTradeNo,
      out_request_no: requestNo,
      refund_status: refund.status,
      alipay_refund_status: result.refund_status || '',
      code: result.code
    }
  };
}

async function closeTrade(order) {
  if (order.status === 'PAID') return { status: 409, body: { error: 'order_already_paid' } };
  const latest = await queryTrade(order);
  if (latest.state === 'PAID') return { status: 409, body: { error: 'order_already_paid' } };
  if (latest.state === 'CLOSED') return { status: 200, body: { order: order.outTradeNo, state: 'CLOSED' } };
  const result = await sdk.exec('alipay.trade.close', {
    bizContent: { out_trade_no: order.outTradeNo }
  }, { validateSign: true });
  if (result.code === '10000' || result.sub_code === 'ACQ.TRADE_NOT_EXIST') {
    order.status = 'CLOSED';
    saveStore();
    return { status: 200, body: { order: order.outTradeNo, state: 'CLOSED' } };
  }
  return { status: 502, body: { order: order.outTradeNo, state: order.status, code: result.code, sub_code: result.sub_code || '' } };
}

function isPaidNotification(params) {
  const paid = params.trade_status === 'TRADE_SUCCESS' || params.trade_status === 'TRADE_FINISHED';
  return paid && !params.out_biz_no && !params.gmt_refund && !params.refund_fee;
}

function sellerMatches(params) {
  if (config.sellerId && params.seller_id === config.sellerId) return true;
  if (config.sellerEmail && params.seller_email === config.sellerEmail) return true;
  return false;
}

function plain(res, text) {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function notifyFail(res, reason, params) {
  console.warn(`[pay] 异步通知拒绝：${reason} order=${params.out_trade_no || '-'} notify=${params.notify_id || '-'}`);
  return plain(res, 'fail');
}

async function handleNotify(req, res) {
  let params;
  try {
    params = await readForm(req);
  } catch {
    return plain(res, 'fail');
  }
  try {
    if (!sdk || params.app_id !== config.appId) return notifyFail(res, 'app_id 不匹配', params);
    if (!sdk.checkNotifySignV2(params)) return notifyFail(res, '验签失败', params);
    const order = store.orders[params.out_trade_no];
    if (!order) return notifyFail(res, '本地订单不存在', params);
    if (normalizeAmount(params.total_amount) !== order.amount) return notifyFail(res, '金额不一致', params);
    if (!sellerMatches(params)) return notifyFail(res, '收款方不一致', params);

    const eventKey = params.notify_id || `${params.trade_no}:${params.trade_status}:${params.gmt_refund || ''}`;
    if (store.notifyIds[eventKey]) return plain(res, 'success');

    if (isPaidNotification(params)) {
      markPaid(order, params.trade_no, 'notify');
    } else if (params.trade_status === 'TRADE_CLOSED' && order.status === 'PENDING_PAYMENT') {
      order.status = 'CLOSED';
    }
    store.notifyIds[eventKey] = new Date().toISOString();
    saveStore();
    return plain(res, 'success');
  } catch {
    return notifyFail(res, '处理异常', params);
  }
}

function json(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(body));
}

const PUBLIC_CORS = { 'Access-Control-Allow-Origin': '*' };

async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')).entries());
}

function adminAllowed(req) {
  const marker = String(req.headers['x-pay-admin'] || '');
  if (!marker) return false;
  if (config.adminToken) {
    const given = Buffer.from(marker);
    const expected = Buffer.from(config.adminToken);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }
  return config.mode === 'sandbox';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function returnPage(order) {
  const safeOrder = ORDER_PATTERN.test(order) ? order : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>支付结果确认</title>
<style>
body{font:14px/1.6 "Microsoft YaHei UI",sans-serif;background:#f5f6f8;color:#18191d;margin:0}
main{max-width:520px;margin:64px auto;background:#fff;border:1px solid #dfe2e8;border-radius:14px;padding:28px;box-shadow:0 8px 24px rgba(0,0,0,.06)}
h1{font-size:20px;margin:0 0 8px}p{color:#666a75;margin:8px 0}code{background:#f2f4f8;padding:2px 6px;border-radius:6px}
#state.ok{color:#14803c;font-weight:600}
button{margin-top:18px;padding:10px 16px;border:1px solid #2f6fed;border-radius:10px;background:#2f6fed;color:#fff;cursor:pointer;font-size:14px}
</style></head><body><main>
<h1>支付结果确认</h1>
<p>订单号：<code>${safeOrder ? escapeHtml(safeOrder) : '—'}</code></p>
<p id="state">${safeOrder ? '正在确认支付结果…' : '没有找到订单信息。请回到工具里点击“检查支付状态”。'}</p>
<button type="button" onclick="window.close()">关闭此页面</button>
</main>
<script>
(function () {
  var order = ${JSON.stringify(safeOrder)};
  var node = document.getElementById('state');
  if (!order) return;
  var tries = 0;
  function retry(text) {
    if (++tries < 10) { setTimeout(poll, 3000); } else { node.textContent = text; }
  }
  function poll() {
    fetch('/api/query?order=' + encodeURIComponent(order), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.state === 'PAID') { node.textContent = '支付成功，已确认到账。回到工具点击“检查支付状态”即可解锁。'; node.className = 'ok'; return; }
        if (d.state === 'CLOSED') { node.textContent = '订单已关闭，未完成支付。'; return; }
        retry('暂未确认到支付结果，请稍后在工具里点击“检查支付状态”。');
      })
      .catch(function () { retry('查询失败，请稍后在工具里点击“检查支付状态”。'); });
  }
  poll();
})();
</script></body></html>`;
}

function notReady(res) {
  return json(res, 503, {
    error: 'pay_not_configured',
    message: sdkError
      ? '支付配置无法加载，请检查密钥配置。'
      : '尚未配置支付宝密钥。沙箱请确认项目根 .alipay-sandbox.json；生产请设置 AIPAY_ENV=production 并在 .env 填写 AIPAY_APP_ID / AIPAY_PRIVATE_PKCS_KEY / AIPAY_ALIPAY_PUBLIC_KEY。'
  }, PUBLIC_CORS);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');

  try {
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return json(res, 200, {
        configured: !!sdk,
        sandbox: config.mode === 'sandbox',
        amount: config.amount,
        subject: config.subject
      }, PUBLIC_CORS);
    }

    if (req.method === 'POST' && url.pathname === '/api/pay') {
      if (!sdk) return notReady(res);
      const outTradeNo = newOrderNo();
      store.orders[outTradeNo] = {
        outTradeNo,
        amount: config.amount,
        subject: config.subject,
        status: 'PENDING_PAYMENT',
        tradeNo: '',
        createdAt: new Date().toISOString(),
        refunds: {}
      };
      saveStore();
      const requestOptions = {
        returnUrl: config.returnUrl,
        bizContent: {
          out_trade_no: outTradeNo,
          total_amount: config.amount,
          subject: config.subject,
          product_code: 'FAST_INSTANT_TRADE_PAY',
          timeout_express: `${ORDER_TIMEOUT_MIN}m`
        }
      };
      if (config.notifyUrl) requestOptions.notifyUrl = config.notifyUrl;
      const paymentHtml = sdk.pageExec('alipay.trade.page.pay', 'POST', requestOptions);
      return json(res, 200, { order: outTradeNo, amount: config.amount, paymentHtml }, PUBLIC_CORS);
    }

    if (req.method === 'GET' && url.pathname === '/api/query') {
      if (!sdk) return notReady(res);
      const orderNo = String(url.searchParams.get('order') || '').trim();
      const order = ORDER_PATTERN.test(orderNo) ? store.orders[orderNo] : null;
      if (!order) return json(res, 404, { error: 'order_not_found' }, PUBLIC_CORS);
      try {
        const latest = order.status === 'PAID' ? { state: 'PAID', tradeStatus: 'TRADE_SUCCESS' } : await queryTrade(order);
        return json(res, 200, {
          order: order.outTradeNo,
          state: latest.state,
          trade_status: latest.tradeStatus,
          total_amount: order.amount
        }, PUBLIC_CORS);
      } catch {
        return json(res, 200, { order: order.outTradeNo, state: order.status === 'PAID' ? 'PAID' : 'UNKNOWN', trade_status: '' }, PUBLIC_CORS);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/notify') {
      return handleNotify(req, res);
    }

    if (req.method === 'GET' && url.pathname === '/pay/return') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(returnPage(String(url.searchParams.get('out_trade_no') || '')));
    }

    if (req.method === 'POST' && ['/api/refund', '/api/refund/query', '/api/close'].includes(url.pathname)) {
      if (!adminAllowed(req)) return json(res, 403, { error: 'admin_required' });
      if (!sdk) return notReady(res);
      const form = await readForm(req);
      const orderNo = String(form.order || '').trim();
      const order = ORDER_PATTERN.test(orderNo) ? store.orders[orderNo] : null;
      if (!order) return json(res, 404, { error: 'order_not_found' });
      let outcome;
      if (url.pathname === '/api/refund') {
        if (order.status !== 'PAID') return json(res, 409, { error: 'order_not_paid' });
        outcome = await refundTrade(order, form);
      } else if (url.pathname === '/api/refund/query') {
        outcome = await queryRefund(order, String(form.out_request_no || '').trim());
      } else {
        outcome = await closeTrade(order);
      }
      return json(res, outcome.status, outcome.body);
    }

    return json(res, 404, { error: 'not_found' });
  } catch {
    if (!res.headersSent) return json(res, 502, { error: 'alipay_gateway_error' }, PUBLIC_CORS);
    res.end();
  }
});

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`端口 ${config.port} 已被占用：支付服务可能已在运行。换端口请设置 PAY_PORT。`);
  } else {
    console.error(`支付服务启动失败：${error && error.code ? error.code : 'unknown'}`);
  }
  process.exit(1);
});

server.listen(config.port, config.bind, () => {
  if (!sdk) {
    console.log(`支付服务已启动（未配置密钥）：http://${config.bind}:${config.port}`);
    console.log('沙箱：确认项目根 .alipay-sandbox.json；生产：AIPAY_ENV=production 并在 .env 配置密钥。');
    return;
  }
  console.log(`支付服务已启动：http://${config.bind}:${config.port}（${config.mode === 'sandbox' ? '沙箱环境' : '生产环境'}）`);
  console.log(`同步回跳：${config.returnUrl}`);
  console.log(config.notifyUrl ? `异步通知：${config.notifyUrl}` : '未配置 PAY_NOTIFY_URL：下单不传 notify_url，由服务端主动查单确认结果。');
  if (config.notifyUrl && !config.sellerId && !config.sellerEmail) {
    console.warn('未配置 AIPAY_SELLER_ID：异步通知会因收款方无法核对而被拒绝，支付结果改由主动查单确认。');
  }
  reconcilePending();
  setInterval(reconcilePending, 60 * 1000);
});
