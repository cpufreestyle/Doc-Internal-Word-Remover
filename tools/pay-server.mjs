#!/usr/bin/env node
/**
 * pay-server.mjs —— 支付宝「即刻收直连」收款服务（可选组件）
 *
 *   POST /api/pay              alipay.aipay.nowpaydirect.purchase.create，返回 { order, purchaseUrl }
 *   GET  /api/query?order=     alipay.aipay.nowpaydirect.purchase.query，确认购买结果与交易号
 *   GET  /api/access           alipay.aipay.nowpaydirect.purchase.consult，查询买断权益与购买入口
 *   GET  /pay/return           购买回跳结果页（只展示，结果以服务端查询为准）
 *   GET  /api/status           服务状态
 *
 * 与开放平台网页支付的区别：
 *   即刻收直连的商品、档位与价格都在支付宝「即刻收」管理小程序里配置，
 *   应用不传价格。购买入口由接口按需签发，链接会轮换，不能自行拼接或解析。
 *   支付结果以 purchase.query 为准，回跳只表示页面返回。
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
// 购买入口的有效期由支付宝决定；本地只保留最长的对账窗口，
// 超过后仍可查询 purchase.query，但不再无限期保留待支付状态。
const PURCHASE_LINK_MAX_AGE_MS = 2 * 60 * 60 * 1000;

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
      alipayPublicKey: String(app.alipayPublicKey)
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
      gateway: env('AIPAY_GATEWAY', PRODUCTION_GATEWAY).replace(/\?.*$/, '')
    };
Object.assign(config, {
  port,
  // 公网部署时把绑定地址改成 0.0.0.0；默认仍只听回环，避免把收款接口直接暴露到公网。
  bind: env('PAY_BIND', '127.0.0.1'),
  subject: env('PAY_SUBJECT', '文档敏感词批量清除工具 · 支持开发者'),
  // 即刻收直连的外部商品标识（在支付宝「即刻收」管理小程序商品详情页复制）。
  outProductId: env('AIPAY_OUT_PRODUCT_ID'),
  // 权益受益人标识：与本机安装标识绑定，稳定且唯一，不能用付款账号。
  buyerId: env('AIPAY_EXTERNAL_BUYER_ID'),
  // 可选：锁定购买档位；不传则由用户在支付宝托管页自行选择。
  skuId: env('AIPAY_SKU_ID'),
  returnUrl: env('PAY_RETURN_URL') || `${publicBase}/pay/return`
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

function configured() {
  return !!(config.appId && config.privateKey && config.alipayPublicKey && config.outProductId && config.buyerId);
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
    return { orders: saved.orders || {}, purchaseEntries: saved.purchaseEntries || {} };
  } catch {
    return { orders: {}, purchaseEntries: {} };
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

// 购买入口复用：同一个受益人用同一个幂等请求号，入口在有效期内保持不变，
// 这样打印出来的二维码/链接可以长期使用；只有入口失效后才换新请求号重建。
function purchaseEntryFor(buyerId) {
  const existing = store.purchaseEntries[buyerId];
  if (existing && existing.purchaseUrl) {
    const expired = existing.expireTime
      ? Date.now() > Date.parse(existing.expireTime.replace(/-/g, '/'))
      : Date.now() - Date.parse(existing.createdAt) > PURCHASE_LINK_MAX_AGE_MS;
    if (!expired) return existing;
  }
  const entry = {
    outRequestNo: newOrderNo(),
    buyerId,
    purchaseUrl: '',
    purchaseQrCode: '',
    expireTime: '',
    createdAt: new Date().toISOString()
  };
  store.purchaseEntries[buyerId] = entry;
  saveStore();
  return entry;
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

// purchase.query 的 purchase_status 只有三种取值：
//   SUCCESS  购买成功；WAIT_PAY 等待付款；UNKNOWN 参数不全、无法确认。
const PURCHASE_STATE = {
  SUCCESS: 'PAID',
  WAIT_PAY: 'PENDING_PAYMENT',
  UNKNOWN: 'UNKNOWN'
};

async function queryTrade(order) {
  const result = await sdk.exec('alipay.aipay.nowpaydirect.purchase.query', {
    bizContent: {
      out_product_id: order.outProductId,
      external_buyer_id: order.buyerId,
      out_request_no: order.outRequestNo
    }
  }, { validateSign: true });
  if (result.code !== '10000') {
    // 参数不全或查不到订单时不能判定支付失败，保持本地状态等待下次补偿。
    console.warn(`[pay] 查单未确认 order=${order.outTradeNo} code=${result.code} sub=${result.sub_code || '-'}`);
    return { state: order.status, tradeStatus: '', code: result.code, subCode: result.sub_code || '' };
  }
  const state = PURCHASE_STATE[result.purchase_status] || 'UNKNOWN';
  if (state === 'PAID') {
    markPaid(order, result.trade_no, 'query');
  } else if (state === 'PENDING_PAYMENT') {
    const expired = Date.now() - Date.parse(order.createdAt) > PURCHASE_LINK_MAX_AGE_MS;
    if (expired && order.status === 'PENDING_PAYMENT') {
      order.status = 'EXPIRED';
      order.closedBy = 'local_expire';
      saveStore();
    }
  }
  return {
    state: order.status === 'PAID' ? 'PAID' : state,
    tradeStatus: result.purchase_status || '',
    tradeNo: result.trade_no || '',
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

// 买断商品的访问决策：ALLOW 放行、PURCHASE_REQUIRED 引导购买、DENY 不放行。
// 支付结果一律以 purchase.query 为准，回跳参数不作为成功依据。
async function consultPurchase(order) {
  const result = await sdk.exec('alipay.aipay.nowpaydirect.purchase.consult', {
    bizContent: {
      out_product_id: order.outProductId,
      external_buyer_id: order.buyerId,
      callback_url: config.returnUrl
    }
  }, { validateSign: true });
  if (result.code !== '10000') {
    return { decision: 'UNKNOWN', reasonCode: result.sub_code || '', code: result.code, chargingOptions: [] };
  }
  return {
    decision: result.decision || 'UNKNOWN',
    reasonCode: result.reason_code || '',
    capabilityStatus: result.capability_status || '',
    productName: result.product_name || '',
    purchaseUrl: result.purchase_url || '',
    purchaseQrCode: result.purchase_qr_code || '',
    chargingOptions: result.charging_options || [],
    validFrom: result.valid_from || '',
    validUntil: result.valid_until || '',
    code: result.code
  };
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
        productId: config.outProductId || null,
        subject: config.subject
      }, PUBLIC_CORS);
    }

    if (req.method === 'POST' && url.pathname === '/api/pay') {
      if (!sdk) return notReady(res);
      const outTradeNo = newOrderNo();
      const order = {
        outTradeNo,
        outRequestNo: '',
        outProductId: config.outProductId,
        buyerId: config.buyerId,
        status: 'PENDING_PAYMENT',
        tradeNo: '',
        createdAt: new Date().toISOString()
      };
      const entry = purchaseEntryFor(config.buyerId);
      order.outRequestNo = entry.outRequestNo;

      if (!entry.purchaseUrl) {
        const bizContent = {
          out_request_no: entry.outRequestNo,
          out_product_id: order.outProductId,
          external_buyer_id: order.buyerId
        };
        if (config.skuId) bizContent.sku_id = config.skuId;
        if (config.returnUrl) bizContent.callback_url = config.returnUrl;
        const result = await sdk.exec('alipay.aipay.nowpaydirect.purchase.create', { bizContent }, { validateSign: true });
        if (result.code !== '10000' || !result.purchase_url) {
          console.warn(`[pay] 创建购买入口失败 order=${outTradeNo} code=${result.code} sub=${result.sub_code || '-'}`);
          delete store.purchaseEntries[config.buyerId];
          saveStore();
          return json(res, 502, {
            error: 'purchase_create_failed',
            code: result.code,
            sub_code: result.sub_code || '',
            message: '支付宝未能签发购买入口，请稍后重试。'
          }, PUBLIC_CORS);
        }
        entry.purchaseUrl = result.purchase_url;
        entry.purchaseQrCode = result.purchase_qr_code || '';
        entry.expireTime = result.expire_time || '';
        saveStore();
      }
      store.orders[outTradeNo] = order;
      saveStore();
      return json(res, 200, {
        order: outTradeNo,
        purchaseUrl: entry.purchaseUrl,
        purchaseQrCode: entry.purchaseQrCode,
        expireTime: entry.expireTime
      }, PUBLIC_CORS);
    }

    if (req.method === 'GET' && url.pathname === '/api/query') {
      if (!sdk) return notReady(res);
      const orderNo = String(url.searchParams.get('order') || '').trim();
      const order = ORDER_PATTERN.test(orderNo) ? store.orders[orderNo] : null;
      if (!order) return json(res, 404, { error: 'order_not_found' }, PUBLIC_CORS);
      try {
        const latest = order.status === 'PAID'
          ? { state: 'PAID', tradeStatus: 'SUCCESS', tradeNo: order.tradeNo }
          : await queryTrade(order);
        return json(res, 200, {
          order: order.outTradeNo,
          state: latest.state,
          trade_status: latest.tradeStatus,
          trade_no: latest.tradeNo || order.tradeNo || ''
        }, PUBLIC_CORS);
      } catch {
        return json(res, 200, { order: order.outTradeNo, state: order.status === 'PAID' ? 'PAID' : 'UNKNOWN', trade_status: '' }, PUBLIC_CORS);
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/access') {
      if (!sdk) return notReady(res);
      const orderNo = String(url.searchParams.get('order') || '').trim();
      const order = ORDER_PATTERN.test(orderNo) ? store.orders[orderNo] : null;
      const target = order || {
        outProductId: config.outProductId,
        buyerId: config.buyerId
      };
      const consult = await consultPurchase(target);
      return json(res, 200, {
        order: order ? order.outTradeNo : '',
        decision: consult.decision,
        reason_code: consult.reasonCode,
        capability_status: consult.capabilityStatus || '',
        purchase_url: consult.purchaseUrl || '',
        purchase_qr_code: consult.purchaseQrCode || '',
        charging_options: consult.chargingOptions,
        valid_from: consult.validFrom || '',
        valid_until: consult.validUntil || ''
      }, PUBLIC_CORS);
    }

    if (req.method === 'GET' && url.pathname === '/pay/return') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(returnPage(String(url.searchParams.get('order') || url.searchParams.get('out_trade_no') || '')));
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
    console.log('还需配置 AIPAY_OUT_PRODUCT_ID（即刻收外部商品 ID）与 AIPAY_EXTERNAL_BUYER_ID（权益受益人标识）。');
    return;
  }
  console.log(`支付服务已启动：http://${config.bind}:${config.port}（${config.mode === 'sandbox' ? '沙箱环境' : '生产环境'}）`);
  console.log(`外部商品 ID：${config.outProductId}`);
  console.log(`购买回跳：${config.returnUrl}`);
  console.log('支付结果以 purchase.query 为准，本服务不接收异步通知。');
  reconcilePending();
  setInterval(reconcilePending, 60 * 1000);
});
