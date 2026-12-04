# 交接文档 — Doc-Internal-Word-Remover

> **生成于 2026-12-03**，由 michaelqiu 出品。
> 本文件描述项目当前状态、已完成工作与下一步行动，供任意接手者快速恢复。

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
| main | `ecc666b` feat(pay): 支持开发者面板显示金额 | ✅ GitHub = Gitee = 本地 |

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

## 5. 支付宝接入现状 🔴 待完成

### 已完成
- 支付宝开放平台应用已创建并上线，AppID：`2021007124675060`
- `tools/pay-server.mjs`：完整的本地支付服务（下单 / 查单 / 异步通知验签 / 退款 / 关单）
- `tools/test-pay.mjs`：14 项测试，沙箱配置下本地全通过
- 公网演示站已上线，可用于签约材料证明
- 签约材料截图已存：`output/签约材料/`（首页 / 商品页 / 支付页）

### 卡点：商家签约需要营业执照
支付宝"电脑网站支付"要求账号是**商家身份**（个体工商户或企业）。用户当前账号为个人账号（邱明，手机尾号 68）。

**解决路径**
1. 用支付宝 App 把账号升级为个体工商户（有营业执照就行，用户已有上海贝集影视文化有限公司的执照）
2. 完成商家签约
3. 签约生效后启动本地支付服务，完成一笔 ¥9.90 实际支付
4. 把支付宝交易号填进 PAYATHON 2026 作品表单，12.09 截止

### 凭证位置（本机保留，不上传仓库）
- 沙箱配置：`D:\workspace\Doc-Internal-Word-Remover\.alipay-sandbox.json`
- 生产密钥：`D:\workspace\Doc-Internal-Word-Remover\.env`（待签约完成后填写）

---

## 6. PAYATHON 2026 参赛

- 赛道：**Vibe Pay 主赛道**
- 参赛页面：<https://aipay.alipay.com/community/events/payathon-2026>
- 作品页：<https://aipay.alipay.com/community/events/payathon-2026/me/works/new>
- **作品截止：2026-12-09**
- 状态：表单已填写完毕，等待一笔真实支付宝交易号填入后提交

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
| 支付宝商家签约 | 🔴 阻塞支付 | 需要用户手动升级账号为个体工商户 |
| PAYATHON 作品提交 | 🟡 等支付 | 表单已填，等真实交易号 |
| Z 盘扫描最终合并报告 | 🟡 可选 | 多轮分片结果待合并成一份 HTML+CSV |

---

## 9. 技术栈

- **前端**：纯原生 HTML / CSS / JS，无构建工具，零运行时依赖
- **扫描核心**：Node.js ESM，处理 OOXML (docx/xlsx/pptx) 和纯文本
- **支付服务**：Node.js + `alipay-sdk@4.14.0`（devDependency，不打包进工具）
- **测试**：自研轻量 runner（`test/runner.mjs`）+ Playwright（浏览器冒烟）
- **CI/CD**：GitHub Actions（`release.yml`），每次发版自动跑 Node 测试 + 浏览器冒烟
