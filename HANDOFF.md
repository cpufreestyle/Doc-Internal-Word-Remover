# 交接文档 — Doc-Internal-Word-Remover

> **生成于 2026-12-09**（2026-12-03 初版，2026-12-07 / 2026-12-08 / 2026-12-09 多次更新），由 michaelqiu 出品。
> 本文件描述项目当前状态、已完成工作与下一步行动，供任意接手者快速恢复。

> **📌 2026-12-09 速览（最新状态）**
>
> 1. ✅ **PAYATHON 2026 作品已提交并生效**（2026-12-08），赛道 Vibe Pay，交易号已填入，**截止日前已完成，无需再交**。
> 2. ✅ **「即刻收」智能收款套件已审核通过**（用户 2026-12-09 确认），账号风控阻塞**已解除**。
> 3. 🔧 **即刻收直连生产只差两个环境变量**：`.env` 缺 `AIPAY_OUT_PRODUCT_ID` 与
>    `AIPAY_EXTERNAL_BUYER_ID`，补上即可跑通 `alipay.aipay.nowpaydirect.*` 正式收款。
> 4. ✅ **爱猹收（观猹）路线已完全闭环**：正式商品已激活，买家已付款，`/api/access` 返回 `granted`（永久买断）。
> 5. 📌 遗留：两件同名作品（平台无删除入口，见第 6 节），走官方群人工下架。

---

## 1. 项目一句话

**文档密级词清理工具**：纯本地运行的网页工具，把 Word / Excel / PPT 里的"内部""秘密""机密""绝密"等密级标识批量清除，无需上传服务器，支持拖入处理与写回原文件。

- 公网演示：<https://cpufreestyle.github.io/Doc-Internal-Word-Remover/>
- GitHub：<https://github.com/cpufreestyle/Doc-Internal-Word-Remover>
- Gitee：<https://gitee.com/cpufreestyle/Doc-Internal-Word-Remover>
- 本地工作区：`D:\workspace\Doc-Internal-Word-Remover`

---

## 2. 仓库现状

| 分支 | 最新 commit | 两端同步 |
|------|-------------|---------|
| main | `b561ae0` docs: Z盘最终扫描报告完成 | ✅ GitHub = Gitee = 本地 |

**最近版本历史**（CHANGELOG.md 有详情）

| 版本 | 时间 | 核心内容 |
|------|------|---------|
| v4.98.5 | 2026-11-30 | 接入支付宝 Vibe Pay；新增图标；支付端口 CSP 修复 |
| v4.98.4 | 2026-11-18 | 修复坏文件让整轮扫描崩溃的 bug |
| v4.98.3 | 2026-11-17 | 浏览器冒烟接入 CI；Playwright 升级修 CVE |
| v4.98.2 | 2026-11-17 | 发版流程加浏览器端冒烟 |

---

## 3. 目录结构关键文件

```
Doc-Internal-Word-Remover/
├── index.html            # 主页面（纯静态，无构建步骤）
├── js/                   # 前端逻辑
│   ├── app.js            # 核心入口
│   ├── pay.js            # 支付前端（调 tools/pay-server.mjs）
│   └── ...
├── scan.mjs              # Z 盘/文件夹扫描 CLI（Node.js）
├── tools/
│   ├── pay-server.mjs    # 本地支付服务（端口 8093）
│   └── test-pay.mjs      # 支付测试套件（14 项）
├── assets/
│   ├── app-icon.svg      # 程序图标（矢量）
│   ├── app-icon.png      # 1024×1024 PNG
│   └── app-icon.ico      # Windows ICO（16–256px）
├── docs/部署.md           # 公网部署指南
├── CHANGELOG.md          # 完整版本历史
├── README.md             # 中文说明
└── README_EN.md          # 英文说明
```

---

## 4. 本地开发与运行

```powershell
# 启动本地工具（无需构建）
cd D:\workspace\Doc-Internal-Word-Remover
npx serve . -p 8080     # 或任意静态服务器
# 浏览器打开 http://127.0.0.1:8080

# 启动本地支付服务（需要 .env 或 .alipay-sandbox.json）
node tools/pay-server.mjs
# 默认端口 8093，支付页面会自动检测

# Z 盘文件扫描（只读，不修改任何文件）
node scan.mjs --dir Z:\ --keywords 内部,秘密,机密,绝密 --depth 999
```

---

## 5. 支付宝接入现状 ✅ 即刻收过审（2026-12-09）

### 5.1 工程侧：已完成

- 支付宝开放平台应用已创建并上线，AppID：`2021007124675060`（应用名「文档密级词清理」）
- `tools/pay-server.mjs`：完整的本地支付服务（下单 / 查单 / 异步通知验签 / 退款 / 关单）
- `tools/test-pay.mjs`：14 项测试，沙箱配置下本地全通过
- 公网演示站已上线：<https://cpufreestyle.github.io/Doc-Internal-Word-Remover/>
- 签约材料截图已存：`output/签约材料/`（首页 / 商品页 / 支付宝收银台 ¥9.90，1440×900）

### 5.2 签约流程进展（2026-12-07，通过 alipay-aipay Skill 推进）

| 步骤 | 状态 | 事实 |
|---|---|---|
| CLI 环境准备 | ✅ READY | Windows 分流 READY，jq / Git Bash / alipay-cli 就绪 |
| 经营类目匹配 | ✅ 已确认 | 从支付宝 217 个类目中匹配为「在线工具」`A0003_B0112`，无需特殊资质 |
| 登录授权 | ✅ 通过 | scope `app:all,fast_instant_trade_pay:write` + MCC 授权有效性校验均通过 |
| 三分支只读发现 | ✅ 完成 | 签约 `NOT_SIGNED`；服务市场 `NOT_APPLICABLE`；应用 `ON_LINE` 可复用 |
| 截图材料上传 | ✅ 成功 | 首页 / 商品页 / 支付页 三张均已上传并取得引用 |
| **签约提交** | 🔴 **失败** | 错误码 `AE05110000001427`：当前账号存在操作行为风险 |
| 应用分支 | 🟡 待用户确认 | 等回复复用 AppID `2021007124675060` |

> **账号身份：个人即可。** 支付宝 AI 付官网 Vibe Pay 产品页明文写着
> 「个人与企业，均可申请」「支持个人与企业申请接入」，
> 见 <https://aipay.alipay.com/products/vibe-pay>。
> 本 Skill 开通的是「基础收款能力 · 网页应用收款」路径，
> 技能包内仅对**企业账号**给出官网引导（`onboarding.enterprise.unsupported`），
> 个人账号正是 Skill 支持的目标用户。
>
> ⚠️ 早期曾误判为「必须个体工商户」——那是把「智能收款套件 / 经营类目」入口的要求
> 套到了本路径上。Vibe Pay 另有「智能收款套件（即刻收直连）」是**定向开放**，
> 需提交留资获批（1～2 个工作日），与本路径不是同一件事。

**签约失败原始信息**（脱敏）

```
错误码：AE05110000001427
错误信息：当前操作存在风险
【签约失败】当前账号存在操作行为风险，请使用当前账号登录支付宝APP"商家安全服务"自助解限。
```

材料本身未被否——三张截图上传成功，接口明确是**账号级风控**，与材料、类目、截图内容无关。

> **✅ 2026-12-09 更新：账号风控已解除，「即刻收」智能收款套件审核通过**
>
> 用户 2026-12-09 确认 **「即刻收」已过审**。此前 `AE05110000001427`
> 的账号级风控阻塞就此解除，无需再走「商家安全服务」解限或「电脑网站支付」申诉。
> 现在主收款路线切换为**即刻收直连**（`alipay.aipay.nowpaydirect.*`），
> 代码侧已就绪，生产启用只差在「即刻收」小程序配置商品档位，
> 并把两个环境变量写入 `.env`（见 5.3）。

> **🔴 历史记录（2026-12-07，已处理，仅存档）：商家平台曾判定风控无法自助解除**
>
> 在商家平台产品中心查看「电脑网站支付」详情页（
> <https://b.alipay.com/page/product-workspace/product-detail/I1080300001000041203>），
> 页面状态直接显示：
>
> ```
> 电脑网站支付
> 审核失败
> 审核失败，原因如下
> 当前账号存在安全风险，暂无法签约。
> [重新申请]  [驳回结果申诉]
> ```
>
> 这解释了为什么「商家安全服务」里找不到可自助解除的限制：
> 限制不在「商家安全服务」这个自助工具范围内，而是**签约审核层面的风控判定**。
> API 侧 `AE05110000001427` 与网页侧结论一致，两条路指向同一个原因。
>
> **后续可尝试的三条路**
> 1. **驳回结果申诉**（推荐先试）：产品详情页的申诉按钮，可提交经营说明、
>    网站链接、收款场景解释，由人工复核。个人身份+新账号+首次签约是常见触发场景。
> 2. **重新申请**：申诉前直接重提大概率仍被拒，建议申诉有结论后再试。
> 3. **改用「即刻收」智能收款套件**：支付宝 App 内搜索「即刻收」小程序，
>    认证与签约在支付宝自己的小程序里完成，不走开放平台签约风控通道。
>    代价是接口要从 `alipay.trade.page.pay` 换成 `alipay.aipay.nowpaydirect.*`，
>    且属「定向开放」需获批（官方称 1～2 个工作日）。
>
> **ego 浏览器环境注意**：开放平台 `open.alipay.com` 的登录态只能维持几秒，
> 每次整页导航都会掉回 `auth.alipay.com`；商家平台 `b.alipay.com` 相对稳定。
> 自动化操作要在单次脚本内完成，不要跨轮次。

### 5.3 卡点与解法（✅ 已解除，现为收尾配置）

**原卡点**：支付宝账号被判定存在操作行为风险，需要本人自助解限。
**当前状态**：✅ **已解除**。用户 2026-12-09 确认「即刻收」智能收款套件**审核通过**，
风控不再阻塞，工程侧无需再做签约申诉。

**Agent 收尾动作（按序，已完成前 2 步）**

1. ✅ **应用分支**：复用 AppID `2021007124675060`，无需新建。
2. ✅ **作品提交**：PAYATHON 作品已于 2026-12-08 提交生效，交易号已填入（见第 6 节）。
3. 🔧 **补齐即刻收生产配置**（当前唯一待办）：
   - 在支付宝「即刻收」小程序（或 AI 付控制台）配置档位商品，拿到**外部商品 ID**；
   - 把两个变量写入 `.env`（见 5.6）：
     ```env
     AIPAY_OUT_PRODUCT_ID=<即刻收小程序里的外部商品 ID>
     AIPAY_EXTERNAL_BUYER_ID=<权益受益人标识>
     ```
   - **实测确认**：截至 2026-12-09，`.env` 中这两个变量**仍为 `null`（未配置）**，
     其余变量（`AIPAY_ENV=production`、`AIPAY_APP_ID=2021007124675060`、
     `AIPAY_GATEWAY=openapi.alipay.com`、`PAY_PORT=8080`）均已就绪。
     未补这两个值前，`charge.query` / `/api/pay` 会返回 `NOT_CONFIGURED`，
     属预期现象，不是代码故障。
4. 🧪 配置完成后跑一笔真实 ¥9.90 下单，确认 `purchaseUrl` / 二维码可出，
   再查单拿到 28 位支付宝交易号（若作品页还要补，回填第 6 节的表单）。

### 5.4 常用命令（Skill 路径已固定）

```powershell
$SKILL = 'C:\Users\michael\.agents\skills\alipay-aipay'
$SESS  = '01a0f1a1-2025-74e0-822f-9d17f4de6356'
$RUN   = '36f1cdcc-0a38-40ab-83d4-8ce3071ca3f1'

# 类目匹配
node "$SKILL\references\normal\scripts\runtime.mjs" mcc resolve-plan --query "<经营描述>" --product-type webpay --root-intent onboarding_only --input-id "<消息ID>" --agent-platform Codex --session-id $SESS --windows-route READY

# 签约提交（三张截图引用）
node "$SKILL\references\normal\scripts\runtime.mjs" sign --product webpay --sales-code I1080300001000041203 --mcc-code A0003_B0112 --mcc-context-receipt "<回执>" --picurl1 "<首页>" --picurl2 "<商品页>" --picurl3 "<支付页>" --telemetry-run-id $RUN --telemetry-history-count N --agent-platform Codex --session-id $SESS --windows-route READY
```

> ⚠️ 注意：`mcc resolve-plan` 必须带 `--input-id`，否则评审状态无法绑定会报
> `MCC_MATCH_ERROR=AGENT_REVIEW_STATE_INVALID`。`--windows-route READY` 也必须显式带上。

### 5.5 已知的环境坑（已踩过）

- **CLI 授权 12-02 过期**，需重新走 `auth init` → `auth open` → `auth wait`，链接有效期 10 分钟
- **11-30 遗留的损坏类目评审缓存**会导致 `AGENT_REVIEW_STATE_INVALID`，
  删除 `~\.cache\alipay-aipay-new\mcc-query-tree\<runId>.*.agent-reviews.json` 后重跑即可
- **sales-code 与产品码不同**：签约用 `I1080300001000041203`，
  `I1080300001000041203` 是产品码，写错会导致上下文校验失败
- **回执必须程序化传递**：`MCC_CONTEXT_RECEIPT` 长达 500 字符，手工复制极易出错，
  建议从上一次输出文件用脚本提取后再拼进命令
- **ego 浏览器登录态已过期**，且登录页持续刷新导致 `Page.captureScreenshot` 一直超时；
  支付宝侧操作优先走 CLI 而不是浏览器

### 5.6 凭证位置（本机保留，不上传仓库）

- 沙箱配置：`D:\workspace\Doc-Internal-Word-Remover\.alipay-sandbox.json`
- 生产密钥：`D:\workspace\Doc-Internal-Word-Remover\.env`
  - ✅ 已填：`AIPAY_APP_ID=2021007124675060`、`AIPAY_PRIVATE_PKCS_KEY`、`AIPAY_ALIPAY_PUBLIC_KEY`、
    `AIPAY_ENV=production`、`AIPAY_GATEWAY`、`PAY_PORT=8080`、`PAY_SUBJECT`、`PAY_AMOUNT`，
    以及爱猹收的 `WATCHA_BASE_URL` / `WATCHA_API_KEY` / `WATCHA_ENTITLEMENT_ID` / `WATCHA_AGENT_TOKEN`
  - ❌ **仍缺**：`AIPAY_OUT_PRODUCT_ID`、`AIPAY_EXTERNAL_BUYER_ID`（即刻收生产配置，见 5.3）
  - ⚠️ `.env` 与 `.alipay-sandbox.json` 已在 `.gitignore`，**禁止提交仓库或上传任何平台**

---

## 6. PAYATHON 2026 参赛

- 赛道：**Vibe Pay 主赛道**
- 参赛页面：<https://aipay.alipay.com/community/events/payathon-2026>
- 作品页：<https://aipay.alipay.com/community/events/payathon-2026/me/works/new>
- **作品截止：2026-12-09**
- 状态：✅ **已提交**（2026-12-08）。作品列表显示「文档敏感词清除工具 · Vibe Pay 赛道 · 已生效」，
  交易号 `202612082200（报名手机号，已脱敏）01057`，收款账号 `（报名邮箱，已脱敏）`，
  作品图标用 `assets/app-icon.png`（裁成方形后上传），作品图片为教学视频封面，附件为评审材料 ZIP
- ⚠️ **存在两件同名作品**（`HKWI_27a9dbcf…` 与 `HKWI_c727fb2…`）：脚本提交时页面反复重连，
  首次提交其实已被服务端受理，我又提交了一次。平台**没有删除入口**
  （作品列表、详情页、编辑页、参赛概览全都没有删除/撤回操作，只有「修改内容 → 重新提交」，
  且每次修改会生成一条新记录），因此两件都已生效且都通过了接入凭证核验，
  内容一致且完整，不影响评审，只是占用了 2 个名额（每赛道限 10 件）。
  已确认两件是**独立作品记录**（卡片 HTML 中两个不同 work id），不是同一作品的两个版本。
  作品列表、详情页、编辑页、参赛概览、开发者控制台、参赛权益页均无删除/撤回/下架入口；
  站点为服务端渲染，卡片结构内也没有任何操作按钮；手机端无设备可操作支付宝小程序。
  → 下架只能走参赛概览页的官方群 / 申请与反馈通道人工处理，
  现成文案见 `.ego-payathon/下架多余作品-官方沟通文案.md`。
- 作品形态：**桌面应用**（作品分类与作品类型均为桌面应用，平台 Windows + Linux，
  应用下载地址用 GitHub Release v4.98.4 的 zip；图标、演示封面、评审材料 ZIP 均已上传）
- 收款走**爱猹收（观猹，支付宝 Vibe Pay 合作平台）**，绕开开放平台签约风控与网站 ICP 备案：
  - 应用 `app_01m97w88s6gaqw970zvad7vfr5`，商品「专业版」，一次性买断 ¥9.90
  - 沙箱闭环已验证：`access` → `purchase_required` → 模拟支付 → `access` 返回 `granted`
  - **正式环境已开通（2026-12-08）**：`activation.state=activated`，正式商品
    `sku_01m97xds3r4p7rdqcyk9ckt7h3` 状态 `active`，档位一次性买断 ¥9.90（永久），
    正式权益 `ent_01m97xds3rdf5q63twj5r5g043`，live 服务端 Key `key_01m99qee8fsn9x52xbks1vq5yv`
  - 购买入口由运行时接口下发（`GET /api/access` → `purchase_required` + `purchase.url`/`qr_code_url`），
    链接会轮换，失效时重新取；**收款方不能购买自己的商品**，需用另一个买家支付宝账号付款
  - ⚠️ 沙箱与正式的权益 ID、API Key 不同，`.env` 中必须是正式值，否则报 `404 entitlement_not_found`
  - ✅ **2026-12-08 买家已付款**：本机 `/api/access` 返回 `granted`（永久买断），
    平台不再签发购买入口（这是「获取购买入口失败」的原因，不是故障）
  - ✅ **交易号已填入作品表单**（支付宝交易号 `202612082200…01057`，报名账号已脱敏），
    作品已于截止日前（2026-12-08）提交生效，**此路已闭环，无需再操作**
  - ✅ **桌面端已接上权益服务**：`js/pay.js` 改为按后端类型分流，
    优先用 `entitlement-server`（8090，`/api/access` + `/api/purchase`），
    回退到 `pay-server`（8080，即刻收直连 `/api/pay` + `/api/query`）；
    此前前端只认 pay-server，实际收款的权益服务没被接上，本轮补齐
  - 代码：`tools/watcha-pay.mjs`（控制台 + 运行时客户端）、`tools/entitlement-server.mjs`
    （本地权益闸门），文档 `docs/爱猹收接入.md`，测试 `test-watcha.mjs`（已接入 `npm test`）
- 另一路：即刻收独立接入留资已提交（登记编号 MIA20261207085453AA316CF1，官方 3 个工作日内评估）

---

## 7. Z 盘扫描状态

Z 盘（`\\tjj\ftp`）敏感词扫描已完成，最终合并报告已生成（2026-12-04）。

**最终报告（本机绝对路径）**

- `D:\workspace\Doc-Internal-Word-Remover\output\Z-scan-20261029-final.html`（可交互报告：搜索、违规/合规标记、导入导出判定清单）
- `D:\workspace\Doc-Internal-Word-Remover\output\Z-scan-20261029-final.csv`（CSV 清单，UTF-8 BOM，可直接用 Excel 打开）
- `D:\workspace\Doc-Internal-Word-Remover\output\Z-scan-20261029-final.json`（结构化结果）
- `D:\workspace\Doc-Internal-Word-Remover\output\Z-scan-20261029-final-coverage.json`（覆盖范围与超时目录）

**统计结果**

- 关键词：内部、秘密、机密、绝密
- 有效扫描分片：1366
- 命中文档：1012
- 命中词次数：3352（内部 965 · 秘密 124 · 机密 30 · 绝密 2）
- 覆盖轮次：8 轮（顺序扫描 + 7 轮拆分补扫），最后一轮无未完成目录
- **注意**：报告含真实文件路径，仅供本地使用，禁止提交仓库或上传任何平台

已确认命中样本（交叉核对通过）：
- `Z:\五经普\法产\310113产业附表.xlsx`（内部）
- `Z:\局内数据共享\统计培训\2021十月服务业直播培训.pptx`（内部）
- `Z:\应统尽统\2024\经济运行调度和稳增长相关材料0424.docx`（内部）
- `Z:\TJDC\近年工作简报\2022年工作简报\2022年工作简报第48期-"北转型"主要指标现状简析.docx`（内部）

---

## 8. 已知未解问题

| 问题 | 状态 | 说明 |
|------|------|------|
| 支付宝商家签约 / 账号风控 | ✅ 已解除 | 「即刻收」智能收款套件 2026-12-09 **审核通过**，原 `AE05110000001427` 风控不再阻塞 |
| 支付宝应用分支 | ✅ 已复用 | 复用 AppID `2021007124675060`，无需新建 |
| PAYATHON 作品提交 | ✅ 已完成 | 作品「文档敏感词清除工具」已于 2026-12-08 提交生效，交易号已填入（Vibe Pay 赛道） |
| Z 盘扫描最终合并报告 | ✅ 已完成 | 见第 7 节，1012 个命中文档 |
| 即刻收直连生产配置 | 🟡 待补 2 项 | 代码已切到 `alipay.aipay.nowpaydirect.*`（`tools/pay-server.mjs` / `js/pay.js`）；`.env` 缺 `AIPAY_OUT_PRODUCT_ID` 与 `AIPAY_EXTERNAL_BUYER_ID`（实测 2026-12-09 为 `null`），补齐前接口返回 `NOT_CONFIGURED` |
| 爱猹收（观猹）收款 | ✅ 已闭环 | 正式商品已激活，买家已付款，`/api/access` 返回 `granted`（永久买断） |
| 重复作品下架 | 🟡 待人工 | 平台无自助删除入口，见第 6 节，走官方群沟通文案人工处理 |

---

## 9. 技术栈

- **前端**：纯原生 HTML / CSS / JS，无构建工具，零运行时依赖
- **扫描核心**：Node.js ESM，处理 OOXML (docx/xlsx/pptx) 和纯文本
- **支付服务**：Node.js + `alipay-sdk@4.14.0`（devDependency，不打包进工具）；
  收款走支付宝「即刻收」直连（`alipay.aipay.nowpaydirect.*`），商品与档位在支付宝侧配置，
  应用不传价格；另有爱猹收（观猹）平台路线，见 `docs/爱猹收接入.md`
- **测试**：自研轻量 runner（`test/runner.mjs`）+ Playwright（浏览器冒烟）
- **CI/CD**：GitHub Actions（`release.yml`），每次发版自动跑 Node 测试 + 浏览器冒烟
