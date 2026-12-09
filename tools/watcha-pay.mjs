#!/usr/bin/env node
/**
 * watcha-pay.mjs —— 爱猹收（观猹，支付宝 Vibe Pay 合作平台）接入客户端
 *
 * 与 pay-server.mjs 的关系：
 *   pay-server.mjs 走支付宝开放平台 alipay.trade.page.pay（电脑网站支付），
 *   需要开放平台应用、已签约的收款产品，签约环节还要求网站 ICP 备案；
 *   本模块走爱猹收：平台已代接 Vibe Pay 智能收款套件，创作者只需用自己的
 *   支付宝账号在支付宝内完成签约与商品配置，个人账号同样可用，
 *   开发阶段也不强制要求公网访问地址。
 *
 * 两类凭证，用途不同，不要混用：
 *   Agent 凭证（WATCHA_AGENT_TOKEN）—— 控制台操作：建应用、建商品、申请配置链接等；
 *   服务端 API Key（WATCHA_API_KEY）—— 产品运行时：检查权益、消耗额度。
 *
 * 文档：https://pay.watcha.cn/agent.md
 *
 * 用法（命令行）：
 *   node tools/watcha-pay.mjs overview
 *   node tools/watcha-pay.mjs app:create '{"name":"文档密级词清理"}'
 *   node tools/watcha-pay.mjs sku:create '{"applicationId":"app_x","name":"专业版","environment":"sandbox"}'
 *   node tools/watcha-pay.mjs sku:sandbox-config '{"applicationId":"app_x","skuId":"sku_y","billingMode":"one_time"}'
 *   node tools/watcha-pay.mjs access '{"entitlementId":"ent_z","userId":"u_1"}'
 *
 * 配置来自 .env（已在 .gitignore 中）与环境变量，环境变量优先。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
export const DEFAULT_BASE_URL = 'https://pay.watcha.cn';

export function readEnvFile(envPath = path.join(root, '.env')) {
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

export function resolveConfig(env = process.env, fileEnv = readEnvFile()) {
  const pick = (key) => {
    const v = env[key];
    if (v !== undefined && v !== '') return String(v).trim();
    const f = fileEnv[key];
    return f === undefined ? '' : String(f).trim();
  };
  return {
    baseUrl: (pick('WATCHA_BASE_URL') || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    agentToken: pick('WATCHA_AGENT_TOKEN'),
    apiKey: pick('WATCHA_API_KEY'),
    entitlementId: pick('WATCHA_ENTITLEMENT_ID'),
  };
}

export function buildUrl(baseUrl, apiPath) {
  const base = String(baseUrl).replace(/\/+$/, '');
  const suffix = String(apiPath).startsWith('/') ? apiPath : `/${apiPath}`;
  return base + suffix;
}

function redact(text) {
  return String(text)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1***')
    .replace(/("(?:token|api_key|apiKey|secret)"\s*:\s*")[^"]+(")/gi, '$1***$2');
}

// 直连 pay.watcha.cn 在部分网络下会连接超时，而本机 HTTP(S)_PROXY 可用。
// 这里按目标地址决定是否走代理，并对不同代理分别缓存调度器。
const dispatcherCache = new Map();

function getDispatcher(baseUrl) {
  let host;
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    return undefined;
  }
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return undefined;

  const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy || '';
  if (!proxyUrl) return undefined;

  const cacheKey = `${host}::${proxyUrl}`;
  if (dispatcherCache.has(cacheKey)) return dispatcherCache.get(cacheKey);

  try {
    // undici 是 alipay-sdk 的间接依赖，这里按需加载，缺失时退回直连。
    const { ProxyAgent } = require('undici');
    const dispatcher = new ProxyAgent(proxyUrl);
    dispatcherCache.set(cacheKey, dispatcher);
    return dispatcher;
  } catch {
    dispatcherCache.set(cacheKey, undefined);
    return undefined;
  }
}

async function request(baseUrl, apiPath, { method = 'GET', token, body } = {}) {
  const headers = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  // 网络抖动与 5xx 偶发；写操作用户可重试，读操作重试无副作用。
  const maxAttempts = method === 'GET' ? 4 : 3;
  let res = null;
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await fetch(buildUrl(baseUrl, apiPath), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        dispatcher: getDispatcher(baseUrl),
        signal: AbortSignal.timeout(30_000)
      });
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, 800 * attempt));
      continue;
    }
    if (res.status >= 500 && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 800 * attempt));
      continue;
    }
    break;
  }
  if (!res) throw lastError;
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = { raw };
  }
  if (!res.ok) {
    const detail = redact(typeof data === 'string' ? data : JSON.stringify(data ?? raw));
    const err = new Error(`爱猹收接口失败 ${method} ${apiPath} → HTTP ${res.status}：${detail}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function createClient(config = resolveConfig()) {
  const consoleApi = (method, apiPath, body) =>
    request(config.baseUrl, apiPath, { method, token: config.agentToken, body });
  const runtimeApi = (method, apiPath, body) =>
    request(config.baseUrl, apiPath, { method, token: config.apiKey, body });
  // 方法统一走 self 上的两个入口，便于测试替换（也便于将来加日志/重试）。
  const self = {
    config,
    consoleApi,
    runtimeApi,

    /* 控制台：应用 */
    overview: () => self.consoleApi('GET', '/api/console/v1/integration-overview'),
    createApplication: (payload) => self.consoleApi('POST', '/api/console/v1/applications', payload),
    getApplication: (applicationId) => self.consoleApi('GET', `/api/console/v1/applications/${applicationId}`),
    setApplicationUrl: (applicationId, applicationUrl) =>
      self.consoleApi('PATCH', `/api/console/v1/applications/${applicationId}/application-url`, {
        application_url: applicationUrl,
      }),

    /* 控制台：商品 */
    listSkus: (applicationId, environment = 'sandbox', page = 1, pageSize = 100) =>
      self.consoleApi(
        'GET',
        `/api/console/v1/applications/${applicationId}/skus?environment=${environment}&page=${page}&page_size=${pageSize}`,
      ),
    createSku: (applicationId, payload) =>
      self.consoleApi('POST', `/api/console/v1/applications/${applicationId}/skus`, payload),
    getSku: (skuId) => self.consoleApi('GET', `/api/console/v1/skus/${skuId}`),
    sandboxState: (applicationId, skuId) =>
      self.consoleApi('GET', `/api/console/v1/applications/${applicationId}/skus/${skuId}/sandbox-state`),
    requestSandboxConfig: (applicationId, skuId, payload) =>
      self.consoleApi(
        'POST',
        `/api/console/v1/applications/${applicationId}/skus/${skuId}/sandbox-configuration-links`,
        payload,
      ),
    liveState: (applicationId, skuId) =>
      self.consoleApi('GET', `/api/console/v1/applications/${applicationId}/skus/${skuId}/alipay-state`),
    requestLiveConfig: (applicationId, skuId, payload) =>
      self.consoleApi(
        'POST',
        `/api/console/v1/applications/${applicationId}/skus/${skuId}/alipay-configuration-links`,
        payload,
      ),
    updateProduct: (applicationId, skuId, payload) =>
      self.consoleApi('PATCH', `/api/console/v1/applications/${applicationId}/skus/${skuId}/alipay/product`, payload),

    /* 控制台：正式环境与凭证 */
    activationState: (applicationId) =>
      self.consoleApi('GET', `/api/console/v1/applications/${applicationId}/activation`),
    activate: (applicationId) =>
      self.consoleApi('POST', `/api/console/v1/applications/${applicationId}/activation`),
    createApiKey: (applicationId, payload) =>
      self.consoleApi('POST', `/api/console/v1/applications/${applicationId}/api-keys`, payload),

    /* 控制台：反馈 */
    listSupportRequests: (applicationId) =>
      self.consoleApi('GET', `/api/console/v1/applications/${applicationId}/support-requests`),
    createSupportRequest: (applicationId, payload) =>
      self.consoleApi('POST', `/api/console/v1/applications/${applicationId}/support-requests`, payload),

    /* 运行时：权益 */
    access: (entitlementId, userId) =>
      self.runtimeApi('POST', '/v1/entitlements/access', {
        entitlement_id: entitlementId,
        user_id: userId,
      }),
    consume: (entitlementId, userId, amount, idempotencyKey) =>
      self.runtimeApi('POST', '/v1/entitlements/consume', {
        entitlement_id: entitlementId,
        user_id: userId,
        amount,
        idempotency_key: idempotencyKey,
      }),
  };
  return self;
}

function parseArgs(argv) {
  const [command, json] = argv;
  let payload = {};
  if (json) {
    try {
      payload = JSON.parse(json);
    } catch (e) {
      throw new Error(`第二个参数应为 JSON：${e.message}`);
    }
  }
  return { command: command || 'overview', payload };
}

async function runCli(argv) {
  const { command, payload } = parseArgs(argv);
  const client = createClient();
  const appId = payload.applicationId || payload.application_id || '';
  const skuId = payload.skuId || payload.sku_id || '';

  switch (command) {
    case 'overview':
      return client.overview();
    case 'app:create':
      return client.createApplication({
        name: payload.name,
        description: payload.description,
        application_url: payload.applicationUrl || payload.application_url,
      });
    case 'app:get':
      return client.getApplication(appId);
    case 'app:url':
      return client.setApplicationUrl(appId, payload.applicationUrl || payload.application_url);
    case 'skus:list':
      return client.listSkus(appId, payload.environment || 'sandbox');
    case 'sku:create':
      return client.createSku(appId, {
        name: payload.name,
        environment: payload.environment || 'sandbox',
      });
    case 'sku:get':
      return client.getSku(skuId);
    case 'sku:sandbox-state':
      return client.sandboxState(appId, skuId);
    case 'sku:sandbox-config':
      return client.requestSandboxConfig(appId, skuId, {
        billing_mode: payload.billingMode || payload.billing_mode,
        quota_unit: payload.quotaUnit || payload.quota_unit,
      });
    case 'sku:live-state':
      return client.liveState(appId, skuId);
    case 'sku:live-config':
      return client.requestLiveConfig(appId, skuId, {
        billing_mode: payload.billingMode || payload.billing_mode,
        quota_unit: payload.quotaUnit || payload.quota_unit,
      });
    case 'sku:product':
      return client.updateProduct(appId, skuId, {
        name: payload.name,
        icon_url: payload.iconUrl || payload.icon_url,
      });
    case 'activation:get':
      return client.activationState(appId);
    case 'activation:post':
      return client.activate(appId);
    case 'key:create':
      return client.createApiKey(appId, {
        name: payload.name || '产品服务端',
        environment: payload.environment || 'sandbox',
      });
    case 'access':
      return client.access(
        payload.entitlementId || payload.entitlement_id || client.config.entitlementId,
        payload.userId || payload.user_id,
      );
    case 'consume':
      return client.consume(
        payload.entitlementId || payload.entitlement_id || client.config.entitlementId,
        payload.userId || payload.user_id,
        Number(payload.amount),
        payload.idempotencyKey || payload.idempotency_key,
      );
    case 'support:list':
      return client.listSupportRequests(appId);
    case 'support:create':
      return client.createSupportRequest(appId, {
        title: payload.title,
        content: payload.content,
      });
    default:
      throw new Error(`未知命令：${command}`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli(process.argv.slice(2))
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error(String(err.message));
      process.exit(1);
    });
}
