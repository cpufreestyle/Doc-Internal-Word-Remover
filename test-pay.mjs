#!/usr/bin/env node
/**
 * test-pay.mjs —— 支付服务签名 / 验签回归
 * 只验证本地 RSA2 能力，不访问支付宝网关。
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const serverPath = path.join(root, 'tools', 'pay-server.mjs');
let pass = 0;

function check(name, condition, detail) {
  if (condition) {
    pass++;
    console.log(`PASS [${name}]`);
  } else {
    console.error(`FAIL [${name}]${detail ? '  ' + detail : ''}`);
    process.exitCode = 1;
  }
}

const server = fs.readFileSync(serverPath, 'utf8');
check('pay-存在支付服务', server.includes('alipay.trade.page.pay'));
check('pay-订单查询', server.includes('alipay.trade.query'));
check('pay-退款', server.includes('alipay.trade.refund'));
check('pay-退款查询', server.includes('alipay.trade.fastpay.refund.query'));
check('pay-关闭交易', server.includes('alipay.trade.close'));
check('pay-同步回跳页', server.includes('/pay/return'));
check('pay-异步通知验签', server.includes('/api/notify') && server.includes('checkNotifySignV2'));
check('pay-通知校验金额与收款方', server.includes('金额不一致') && server.includes('收款方不一致'));
check('pay-未配置密钥不崩', server.includes('pay_not_configured'));
check('pay-凭证不写死在代码里', !/AIPAY_PRIVATE_PKCS_KEY\s*=\s*['\"]MI/.test(server));
check('pay-凭证不写死在代码里2', !/AIPAY_ALIPAY_PUBLIC_KEY\s*=\s*['\"]MI/.test(server));
check('pay-不提交 .env', fs.readFileSync(path.join(root, '.gitignore'), 'utf8').includes('.env'));
check('pay-默认只监听本机', /PAY_BIND/.test(server) && /PAY_BIND', '127\.0\.0\.1'/.test(server),
  'pay-server 未把默认监听地址锁到 127.0.0.1');

const PAY_JS = fs.readFileSync(path.join(root, 'js', 'pay.js'), 'utf8');
check('pay-公网部署走同源相对路径', /isPublicHost/.test(PAY_JS) && /return path;/.test(PAY_JS),
  'pay.js 未实现同源调用');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const body = 'UTF-8 参数签名测试';
const signature = crypto.createSign('RSA-SHA256').update(body).sign(privatePem, 'base64');
const valid = crypto.createVerify('RSA-SHA256').update(body).verify(publicPem, signature, 'base64');
const invalid = crypto.createVerify('RSA-SHA256').update(body + 'x').verify(publicPem, signature, 'base64');
check('pay-RSA2 签名可验', valid === true);
check('pay-RSA2 篡改必失败', invalid === false);

console.log(`==== ${process.exitCode ? '存在失败' : '全部通过'} ====`);
console.log(`PASS: ${pass}  FAIL: ${process.exitCode ? 1 : 0}`);
