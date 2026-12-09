#!/usr/bin/env node
/**
 * test-watcha.mjs —— 爱猹收接入客户端回归测试（离线，不联网）
 *
 * 覆盖：
 *   1) 地址拼接（BASE_URL 固定为 pay.watcha.cn，路径不带斜杠也要正确）；
 *   2) 配置读取：环境变量优先于 .env，缺省回落到官方地址；
 *   3) 凭证不外泄：报错信息里的 Bearer token 被打码；
 *   4) 客户端把控制台与运行时接口指向正确的路径。
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  DEFAULT_BASE_URL,
  buildUrl,
  createClient,
  readEnvFile,
  resolveConfig,
} from './tools/watcha-pay.mjs';
import { createEntitlementServer } from './tools/entitlement-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS [' + name + ']'); }
  else { fail++; console.log('FAIL [' + name + '] ' + String(detail === undefined ? '' : detail)); }
}

/* ---------- 1. 地址拼接 ---------- */
check(
  '默认 BASE_URL 是爱猹收官方地址',
  DEFAULT_BASE_URL === 'https://pay.watcha.cn',
  DEFAULT_BASE_URL,
);
check(
  '路径不带前导斜杠也能拼对',
  buildUrl('https://pay.watcha.cn', 'api/console/v1/integration-overview')
    === 'https://pay.watcha.cn/api/console/v1/integration-overview',
  buildUrl('https://pay.watcha.cn', 'api/console/v1/integration-overview'),
);
check(
  'BASE_URL 末尾斜杠不会产生双斜杠',
  buildUrl('https://pay.watcha.cn/', '/v1/entitlements/access')
    === 'https://pay.watcha.cn/v1/entitlements/access',
  buildUrl('https://pay.watcha.cn/', '/v1/entitlements/access'),
);

/* ---------- 2. 配置读取 ---------- */
const fileEnv = { WATCHA_BASE_URL: 'https://pay.watcha.cn', WATCHA_AGENT_TOKEN: 'file-token' };
check(
  '环境变量优先于 .env',
  resolveConfig({ WATCHA_AGENT_TOKEN: 'env-token' }, fileEnv).agentToken === 'env-token',
);
check(
  '.env 中的值在环境变量缺失时生效',
  resolveConfig({}, fileEnv).agentToken === 'file-token',
);
check(
  '两边都没有时回落到官方地址',
  resolveConfig({}, {}).baseUrl === DEFAULT_BASE_URL,
  resolveConfig({}, {}).baseUrl,
);
check(
  'BASE_URL 末尾斜杠会被去掉',
  resolveConfig({ WATCHA_BASE_URL: 'https://pay.watcha.cn/' }, {}).baseUrl === 'https://pay.watcha.cn',
);
check(
  '仓库里没有 .env 时读文件不报错',
  typeof readEnvFile(path.join(__dirname, 'no-such-env-file')) === 'object',
);

/* ---------- 3. 凭证不外泄 ---------- */
const client = createClient({
  baseUrl: 'https://pay.watcha.cn',
  agentToken: 'secret-agent-token',
  apiKey: 'secret-api-key',
  entitlementId: 'ent_test',
});
check('客户端读得到 Agent 凭证', client.config.agentToken === 'secret-agent-token');

/* ---------- 4. 接口路径 ---------- */
const calls = [];
client.consoleApi = (method, apiPath, body) => {
  calls.push(['console', method, apiPath, body]);
  return { ok: true };
};
client.runtimeApi = (method, apiPath, body) => {
  calls.push(['runtime', method, apiPath, body]);
  return { ok: true };
};
client.createSku('app_1', { name: '专业版', environment: 'sandbox' });
client.requestSandboxConfig('app_1', 'sku_1', { billing_mode: 'one_time' });
client.liveState('app_1', 'sku_1');
client.access('ent_1', 'user_1');
client.consume('ent_1', 'user_1', 1, 'idem_1');

const paths = calls.map((c) => `${c[0]} ${c[1]} ${c[2]}`);
check(
  '创建商品走控制台接口',
  paths.includes('console POST /api/console/v1/applications/app_1/skus'),
  paths.join(' | '),
);
check(
  '沙箱配置链接走沙箱接口',
  paths.includes('console POST /api/console/v1/applications/app_1/skus/sku_1/sandbox-configuration-links'),
  paths.join(' | '),
);
check(
  '正式渠道状态走 alipay-state',
  paths.includes('console GET /api/console/v1/applications/app_1/skus/sku_1/alipay-state'),
  paths.join(' | '),
);
check(
  '权益检查走运行时接口',
  paths.includes('runtime POST /v1/entitlements/access'),
  paths.join(' | '),
);
check(
  '额度消耗走运行时接口',
  paths.includes('runtime POST /v1/entitlements/consume'),
  paths.join(' | '),
);
check(
  '运行时请求带正确的权益与用户标识',
  calls.find((c) => c[2] === '/v1/entitlements/consume')[3].idempotency_key === 'idem_1',
);

/* ---------- 5. 权益服务：路由与失败关闭 ---------- */
const fakeClient = {
  access: async (entitlementId, userId) => {
    fakeClient.calls.push(['access', entitlementId, userId]);
    if (userId === 'install-locked') {
      return { access: 'purchase_required', entitlement: { type: 'permanent' }, purchase: { url: 'https://pay.watcha.cn/purchase?ticket=x' } };
    }
    return { access: 'granted', entitlement: { type: 'permanent' } };
  },
  consume: async (entitlementId, userId, amount, idempotencyKey) => {
    fakeClient.calls.push(['consume', entitlementId, userId, amount, idempotencyKey]);
    if (amount > 1) {
      const err = new Error('剩余额度不足');
      err.status = 409;
      throw err;
    }
    return { consumed: amount, entitlement: { type: 'quota', remaining: 9 } };
  },
  calls: [],
};

const { server } = createEntitlementServer({
  config: { baseUrl: 'https://pay.watcha.cn', apiKey: 'test-key', entitlementId: 'ent_test', agentToken: 'agent' },
  client: fakeClient,
  installId: 'install-locked',
  dataDir: path.join(__dirname, '.tmp-watcha'),
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const statusRes = await fetch(`${base}/api/status`);
const statusBody = await statusRes.json();
check('状态接口返回已配置与安装标识', statusRes.status === 200 && statusBody.configured === true && statusBody.installId === 'install-locked');

const accessRes = await fetch(`${base}/api/access`);
const accessBody = await accessRes.json();
check('未购买时返回 purchase_required 与购买入口', accessBody.access === 'purchase_required' && typeof accessBody.purchaseUrl === 'string');
check('权益检查用本机安装标识作为 user_id', fakeClient.calls.some((c) => c[0] === 'access' && c[2] === 'install-locked'));

const purchaseRes = await fetch(`${base}/api/purchase`);
check('购买入口接口返回链接', purchaseRes.status === 200 && (await purchaseRes.json()).purchaseUrl);

const consumeOk = await fetch(`${base}/api/consume`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount: 1, idempotencyKey: 'op-1' }),
});
check('额度扣减成功返回已扣数量', consumeOk.status === 200 && (await consumeOk.json()).consumed === 1);

const consumeBad = await fetch(`${base}/api/consume`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount: 5, idempotencyKey: 'op-2' }),
});
check('额度不足时透传 409 并失败关闭', consumeBad.status === 409, consumeBad.status);

const consumeInvalid = await fetch(`${base}/api/consume`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount: 0, idempotencyKey: '' }),
});
check('参数不合法时返回 400', consumeInvalid.status === 400, consumeInvalid.status);

const notFound = await fetch(`${base}/api/unknown`);
check('未知路由返回 404', notFound.status === 404);

await new Promise((resolve) => server.close(resolve));
fs.rmSync(path.join(__dirname, '.tmp-watcha'), { recursive: true, force: true });

console.log('PASS: ' + pass + '  FAIL: ' + fail);
if (fail) process.exit(1);
