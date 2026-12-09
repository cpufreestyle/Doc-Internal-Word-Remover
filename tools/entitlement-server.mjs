#!/usr/bin/env node
/**
 * entitlement-server.mjs —— 爱猹收权益服务（桌面工具的本地付费闸门）
 *
 * 与 pay-server.mjs 的分工：
 *   pay-server.mjs  自己收款（下单、查单、异步通知验签、退款）；
 *   本模块         不自己收款，只回答「这台机器上的用户能不能用高级功能」，
 *                 以及额度类商品的扣减。购买动作交给支付宝托管页完成，
 *                 钱直接结算到绑定的收款支付宝账号。
 *
 * 接口（只监听 127.0.0.1）：
 *   GET  /api/status    { configured, entitlementId, installId }
 *   GET  /api/access    { access, entitlement, purchaseUrl }
 *   GET  /api/purchase  { purchaseUrl }              仅当还能新增购买时返回
 *   POST /api/consume   { amount, idempotencyKey }  额度类商品扣减
 *
 * user_id 用「本机安装标识」：首次启动随机生成，保存在 .pay-data/install-id，
 * 稳定唯一，且不接受客户端传入——避免客户端随便传一个 user_id 就白嫖权益。
 *
 * 配置：.env / 环境变量中的 WATCHA_API_KEY、WATCHA_ENTITLEMENT_ID、WATCHA_BASE_URL。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createClient, resolveConfig } from './watcha-pay.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BODY = 8 * 1024;

function readInstallId(dataDir) {
  const idPath = path.join(dataDir, 'install-id');
  try {
    const existing = fs.readFileSync(idPath, 'utf8').trim();
    if (existing) return existing;
  } catch {
    // 首次运行，下面生成
  }
  const id = 'dwr_' + crypto.randomUUID();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(idPath, id, 'utf8');
  return id;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function createEntitlementServer(options = {}) {
  const config = options.config || resolveConfig();
  const client = options.client || createClient(config);
  const dataDir = options.dataDir || path.join(root, '.pay-data');
  const installId = options.installId || readInstallId(dataDir);
  const entitlementId = config.entitlementId || '';

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/api/status') {
        return sendJson(res, 200, {
          configured: Boolean(config.apiKey && entitlementId),
          entitlementId: entitlementId || null,
          installId,
        });
      }

      if (!config.apiKey || !entitlementId) {
        return sendJson(res, 503, {
          error: 'not_configured',
          message: '未配置 WATCHA_API_KEY / WATCHA_ENTITLEMENT_ID，付费能力暂不可用。',
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/access') {
        const result = await client.access(entitlementId, installId);
        return sendJson(res, 200, {
          access: result.access,
          entitlement: result.entitlement || null,
          purchaseUrl: result.purchase?.url || null,
          qrCodeUrl: result.purchase?.qr_code_url || null,
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/purchase') {
        const result = await client.access(entitlementId, installId);
        if (!result.purchase?.url) {
          return sendJson(res, 404, {
            error: 'no_purchase_entry',
            message: '当前没有可用的购买入口（可能已拥有权益或商品已下架）。',
          });
        }
        return sendJson(res, 200, {
          purchaseUrl: result.purchase.url,
          qrCodeUrl: result.purchase.qr_code_url || null,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/consume') {
        const body = await readBody(req);
        const amount = Number(body.amount);
        if (!Number.isInteger(amount) || amount <= 0) {
          return sendJson(res, 400, { error: 'invalid_request', message: 'amount 必须是正整数。' });
        }
        const idempotencyKey = String(body.idempotencyKey || '');
        if (!idempotencyKey) {
          return sendJson(res, 400, { error: 'invalid_request', message: '缺少 idempotencyKey。' });
        }
        const result = await client.consume(entitlementId, installId, amount, idempotencyKey);
        return sendJson(res, 200, {
          consumed: result.consumed,
          entitlement: result.entitlement || null,
        });
      }

      return sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      return sendJson(res, status, {
        error: 'request_failed',
        message: String(err?.message || err).slice(0, 300),
      });
    }
  });

  return { server, client, config, installId };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { server, config, installId } = createEntitlementServer();
  const port = Number(process.env.WATCHA_PORT || 8090) || 8090;
  server.listen(port, '127.0.0.1', () => {
    console.log(`权益服务已启动：http://127.0.0.1:${port}`);
    console.log(`本机安装标识：${installId}`);
    console.log(
      config.apiKey && config.entitlementId
        ? '已配置爱猹收凭证，可检查权益。'
        : '未配置 WATCHA_API_KEY / WATCHA_ENTITLEMENT_ID，仅 /api/status 可用。',
    );
  });
}
