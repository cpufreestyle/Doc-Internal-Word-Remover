#!/usr/bin/env node
/**
 * test-pay-sandbox.mjs —— 用 .alipay-sandbox.json 对沙箱网关做端到端联调
 *
 *   node tools/test-pay-sandbox.mjs
 *
 * 在临时端口和临时数据目录启动 pay-server.mjs，依次检查：服务状态、下单表单、
 * 网关接收表单并跳转收银台、查单、伪造通知被拒、关闭交易、未支付订单不能退款。
 * 不输出任何密钥；临时订单数据在结束后删除。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!fs.existsSync(path.join(root, '.alipay-sandbox.json'))) {
  console.error('缺少 .alipay-sandbox.json，无法做沙箱联调。');
  process.exit(2);
}

const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwr-pay-test-'));
let pass = 0;
let fail = 0;

function check(name, condition, detail = '') {
  if (condition) { pass++; console.log(`PASS [${name}]`); }
  else { fail++; console.error(`FAIL [${name}]${detail ? '  ' + detail : ''}`); }
}

const child = spawn(process.execPath, [path.join(root, 'tools', 'pay-server.mjs')], {
  cwd: root,
  env: { ...process.env, AIPAY_ENV: '', PAY_PORT: String(port), PAY_DATA_DIR: dataDir, PAY_NOTIFY_URL: '', PAY_ADMIN_TOKEN: '' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
child.stdout.on('data', (d) => { serverLog += d; });
child.stderr.on('data', (d) => { serverLog += d; });

async function waitReady() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/api/status`); if (r.ok) return r.json(); } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('支付服务 10 秒内未启动');
}

function formFields(html) {
  const fields = {};
  for (const m of html.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) {
    fields[m[1]] = m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'");
  }
  return fields;
}

const post = (p, body = '', headers = {}) => fetch(`${base}${p}`, {
  method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }
});

try {
  const status = await waitReady();
  check('sandbox-服务已加载沙箱配置', status.configured === true && status.sandbox === true, JSON.stringify(status));

  const payRes = await post('/api/pay');
  const pay = await payRes.json();
  check('sandbox-下单成功', payRes.status === 200 && /^DWR/.test(pay.order || ''), `status=${payRes.status}`);
  const html = pay.paymentHtml || '';
  const action = (html.match(/action="([^"]+)"/) || [])[1] || '';
  check('sandbox-表单提交到沙箱网关', action.startsWith('https://openapi-sandbox.dl.alipaydev.com/gateway.do'), action.split('?')[0]);
  const fields = formFields(html);
  const query = new URL(action.replace(/&amp;/g, '&')).searchParams;
  const bizRaw = fields.biz_content || query.get('biz_content') || '{}';
  const biz = JSON.parse(bizRaw);
  check('sandbox-业务参数正确', biz.out_trade_no === pay.order && biz.product_code === 'FAST_INSTANT_TRADE_PAY' && biz.total_amount === status.amount, bizRaw);
  check('sandbox-订单有超时', biz.timeout_express === '30m');
  check('sandbox-带同步回跳地址', (query.get('return_url') || fields.return_url || '').endsWith('/pay/return'));

  // 按浏览器的方式把表单提交给网关：验签通过会 302 到收银台，失败会返回错误页
  const body = new URLSearchParams(fields).toString();
  const gw = await fetch(action.replace(/&amp;/g, '&'), {
    method: 'POST', body, redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  const location = gw.headers.get('location') || '';
  const gwText = gw.status === 200 ? (await gw.text()) : '';
  check('sandbox-网关验签通过并跳转收银台', gw.status === 302 && /alipaydev\.com/.test(location) && !/invalid-signature/.test(location),
    `status=${gw.status} location=${location.slice(0, 100)} ${gwText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120)}`);

  const q = await (await fetch(`${base}/api/query?order=${pay.order}`)).json();
  check('sandbox-查单返回待支付', q.state === 'PENDING_PAYMENT', JSON.stringify(q));

  const badOrder = await fetch(`${base}/api/query?order=../../etc`);
  check('sandbox-非法订单号被拒', badOrder.status === 404);

  const forged = await post('/api/notify', new URLSearchParams({
    app_id: '9021000000000000', out_trade_no: pay.order, trade_status: 'TRADE_SUCCESS',
    total_amount: status.amount, trade_no: 'FAKE', sign_type: 'RSA2', sign: 'AAAA'
  }).toString());
  check('sandbox-伪造异步通知被拒', (await forged.text()) === 'fail');
  const afterForged = await (await fetch(`${base}/api/query?order=${pay.order}`)).json();
  check('sandbox-伪造通知不改变订单', afterForged.state !== 'PAID', JSON.stringify(afterForged));

  const noAdmin = await post('/api/close', `order=${pay.order}`);
  check('sandbox-管理接口需要标记', noAdmin.status === 403);

  const refund = await post('/api/refund', `order=${pay.order}`, { 'X-Pay-Admin': '1' });
  check('sandbox-未支付订单不能退款', refund.status === 409);

  const close = await post('/api/close', `order=${pay.order}`, { 'X-Pay-Admin': '1' });
  const closeBody = await close.json();
  check('sandbox-关闭交易', close.status === 200 && closeBody.state === 'CLOSED', `status=${close.status} ${JSON.stringify(closeBody)}`);

  const ret = await (await fetch(`${base}/pay/return?out_trade_no=${pay.order}`)).text();
  check('sandbox-回跳页展示订单号', ret.includes(pay.order));
  const xss = await (await fetch(`${base}/pay/return?out_trade_no=%3Cscript%3E`)).text();
  check('sandbox-回跳页不回显非法参数', !xss.includes('<script>alert') && !xss.includes('&lt;script&gt;'));

  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'orders-sandbox.json'), 'utf8'));
  check('sandbox-订单落盘到临时目录', saved.orders[pay.order] && saved.orders[pay.order].status === 'CLOSED');
  check('sandbox-日志不含密钥', !/MII[A-Za-z0-9+/]{40}/.test(serverLog));
} catch (error) {
  fail++;
  console.error('FAIL [sandbox-运行]', error.message);
} finally {
  child.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

console.log(`==== ${fail ? '存在失败' : '全部通过'} ====`);
console.log(`PASS: ${pass}  FAIL: ${fail}`);
process.exitCode = fail ? 1 : 0;
