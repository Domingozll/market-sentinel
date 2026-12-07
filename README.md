# 行情哨兵 · Market Sentinel

> 本地优先的 OKX 行情指标监控台：用可视化条件组合 Bollinger Bands、KDJ、RSI、MACD 与成交量，在条件由“不满足”变为“满足”时通过 Discord Webhook 或微信 PushPlus 提醒，并保留完整的触发快照。
>
> A local-first OKX market indicator monitor with visual rules, a deterministic edge-triggered engine, Discord or WeChat PushPlus alerts, and a full audit trail. No OKX API key required.

[![CI](https://github.com/Domingozll/market-sentinel/actions/workflows/ci.yml/badge.svg)](https://github.com/Domingozll/market-sentinel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-31d7c2.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D24-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](docker-compose.yml)

> 仅提供行情提醒与记录，不自动下单，不构成投资建议。  
> Not affiliated with OKX, Discord or PushPlus.

![行情哨兵总览](docs/screenshots/overview.png)

> 截图来自本地 Docker 验收环境，展示了一条演示规则。

---

## 目录

- [为什么做这个项目](#为什么做这个项目)
- [功能](#功能)
- [快速开始](#快速开始)
- [首次使用](#首次使用)
- [规则语义](#规则语义)
- [架构](#架构)
- [配置](#配置)
- [通知渠道](#通知渠道)
- [API](#api)
- [开发](#开发)
- [测试](#测试)
- [部署与运维](#部署与运维)
- [安全](#安全)
- [项目结构](#项目结构)
- [路线图](#路线图)
- [贡献](#贡献)
- [常见问题](#常见问题)
- [限制与免责声明](#限制与免责声明)
- [许可证](#许可证)

## 为什么做这个项目

很多指标提醒工具要么依赖托管服务，要么只支持单条件，要么在收盘时用旧数据补发信号。Market Sentinel 关注三件事：

1. **本地优先**：行情、规则、事件和密钥都留在自己的机器上，不需要 OKX API Key。
2. **语义明确**：整条表达式由 false 变 true 才触发；默认收盘确认；数据过期、缺口、断线恢复时不补发旧信号。
3. **可解释**：每条通知都带条件快照；事件保存当时的规则版本，后续编辑规则不会改写历史。

适合个人在本地运行、长期迭代自己的指标规则，也适合作为行情/规则引擎的工程参考。

## 功能

### 行情

- OKX 公共 REST + WebSocket，现货与 USDT 永续。
- 周期：`1m`、`3m`、`5m`、`15m`、`30m`、`1H`、`2H`、`4H`、`1D`。
- WebSocket 断线重连、心跳、REST 对账、历史缺口补洞。
- 1D 使用交易所日界（OKX 实测为 UTC+8）。
- 成交量使用 `volCcyQuote`（报价货币成交额）。

### 指标与条件

- Bollinger Bands：`price`、上/中/下轨、带宽、`%B`、中轨斜率。
- KDJ：K、D、J、金叉/死叉辅助序列。
- RSI（Wilder）、MACD（DIF/DEA/柱）。
- 成交量、均量、量能倍数。
- 独立的“布林中线拐点”信号指标：中线见顶/见底预警与确认，四个 0/1 序列；可调中线周期、减速窗口、触发门槛和标准化窗口。
- AND / OR 嵌套条件组，最多 12 个叶子条件、3 层嵌套。
- 支持指标对固定数值、指标对指标比较。

### 规则引擎

- 整条表达式边沿触发，持续满足不重复。
- 收盘确认默认开启；可逐规则切换盘中触发。
- 多周期使用各自最新已收盘 K 线，同时收盘合并评估。
- `规则 × 品种 × K 线` 数据库唯一键，天然幂等。
- 冷却时间可配置，重启后保留。
- 数据过期、缺口、恢复连接时暂停判断并重建基线。
- 迟到超过 2 分钟的收盘信号直接抑制，不补发。

### 通知与审计

- 通知渠道：Discord Webhook 或微信 PushPlus，二选一。
- Discord Embed 包含规则、品种、周期、价格、条件快照、事件 ID；PushPlus 使用微信文本消息。
- Discord 默认禁止所有 mention；PushPlus 使用 `txt` 模板，不注入 HTML。
- SQLite outbox 投递队列；429 遵守 `Retry-After`；5xx 退避重试；4xx 永久失败。
- 事件详情支持手动重发；投递记录保存触发时的渠道。
- Webhook / PushPlus Token 保存后只显示掩码，不写入日志/诊断/API 响应。

### 界面与工具

- React 19 + ECharts 6 + KLineChart 的本地 UI。
- 总览、图表、规则、事件、设置。
- 实时 SSE 刷新。
- 规则编辑器实时预览、当前判断、Discord / PushPlus 消息预览；提供独立“仅保存（保持状态）”操作：保存后保持当前编辑页，且不改变规则原有的启用/关闭状态。
- 规则编辑器可选择“布林中线拐点”指标；信号条件默认填入 `≥ 1` 并提示 1=触发、0=未触发。
- 规则名称过长时使用省略显示，列表操作按钮保持同一行，不因名称/标签换行串位。
- 固定阈值支持负数和小数（例如 KDJ J ≤ -1.25），输入过程不会被 Number 重置。
- 可按规则过滤美股非交易日（纽约时间周末 + NYSE/Nasdaq 全休市日）。
- 行情图指标可配置：BOLL、KDJ、RSI、MACD、成交量、MA 独立开关，参数即时生效并保存在本机浏览器。
- 统一可搜索币种下拉框：清算、图表、规则筛选、试跑、回放和总览的币种选择均可输入搜索，不再使用原生下拉。
- 专业图表工作台：OKX 全部 24 个 K 线周期（含 UTC 变体）、500 根初始历史、向左分页、SSE 实时最后一根、多 pane、指标名称/参数/当前值图例、画线、规则触发标记、Volume Profile 显隐、CMC 清算侧边指标、PC/移动端全屏。
- HyperTracker 清算地图：直接接入 HyperTracker 清算热力图，纵向分桶柱叠加多空累计面积，OI 历史叠加 Hyperliquid 日交易量柱；每个图表独立刷新并缓存本机，支持缩放/拖动和移动端。
- CMC 清算地图：独立的 Hyperliquid Exact 清算地图模块，手动拉取 CMC 数据，按杠杆区间分色柱、累计多空面积、关键清算位和上下方清算量。
- 响应式移动端布局：底部导航、双列指标卡、可滚动筛选栏、全屏事件抽屉、底部弹层和移动端指标面板。
- 历史回放：保存后的规则可打开独立回放页，选择 24 个 K 线周期和专业图表工作台，在历史 K 线上标注触发序号，并列出时间、价格、模式与条件快照；支持 7/14/30 天或自定义日期/每日时段，不发送通知。
- 仓位计算器：从回放信号点或清单打开，按本金、方向、杠杆、止盈止损、手续费和滑点计算单笔与批量复利收益，显示盈亏比和强平估算。
- 回放结果自动保存到本机 SQLite，重新进入页面直接载入最近一次结果；可切换历史结果，不重复计算。
- 回放行情本地优先：复用已保存 K 线，只对缺失区间增量补齐；内部缺口会阻止运行，首尾数据不足会显示实际覆盖率。
- 安全静态文件服务、CSP、CSRF Origin 校验；默认仅本机访问，可显式开启可信局域网访问。

## 快速开始

### Docker（推荐）

前置要求：Docker Desktop 或 Docker Engine + Compose 插件。

```bash
git clone https://github.com/Domingozll/market-sentinel.git
cd market-sentinel
docker compose up -d --build
```

打开 <http://127.0.0.1:8787>。

```bash
docker compose ps
docker compose logs -f market-sentinel
docker compose down       # 停止并保留 ./data
```

可选环境变量：

```bash
cp .env.example .env
# 编辑 .env：
# BIND_HOST=0.0.0.0          # 可选：允许可信局域网访问
# PROXY_URL=http://127.0.0.1:7890
# NOTIFICATION_CHANNEL=pushplus
# DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
# PUSHPLUS_TOKEN=...
docker compose up -d --build
```

容器默认只把端口发布到宿主机 `127.0.0.1`。数据保存在仓库的 `data/`。

#### 局域网访问

应用本身不提供登录/权限系统。仅在可信局域网中按以下方式开启：

```bash
cp .env.example .env        # 如果还没有 .env
# 编辑 .env：BIND_HOST=0.0.0.0
docker compose up -d
```

用本机局域网 IP 访问，例如 macOS 上：

```bash
ipconfig getifaddr en0      # 例如 192.168.1.4
# 浏览器打开 http://192.168.1.4:8787
```

开启后，任何能访问该端口的人都能查看行情与规则、修改设置和通知凭据，并可创建/删除规则。不要做公网端口转发；如必须跨网络访问，请使用 VPN 或带认证的反向代理，并通过防火墙限制来源。

### 本地开发

要求 Node.js **24+**（使用内置 `node:sqlite`）。

```bash
npm ci

# 终端 1：后端 API + 规则引擎
npm run dev

# 终端 2：Vite 前端（带 /api 代理）
npm run dev:web
# 打开 http://127.0.0.1:5173
```

生产构建：

```bash
npm run build
npm start
# http://127.0.0.1:8787
```

## 首次使用

1. 打开“设置”，选择 Discord 或微信 PushPlus，填写对应凭据并保存。
2. 点击“发送测试消息”，确认对应渠道收到。
3. 进入“规则”，从模板创建一条规则，例如“下轨触及”。
4. 保存并启用；系统会重建当前基线，之后条件从假变真时通知。
5. 在“事件”页查看触发快照、投递状态和错误信息。

![规则编辑器](docs/screenshots/rule-editor.png)

### 可配置行情图

点击行情图右上角的“指标”按钮，可以独立开关 BOLL、成交量、KDJ、RSI、MACD，并调整每个指标的周期、倍数、平滑参数。设置立即作用于主图/副图，并保存在当前浏览器；刷新页面后仍会保留。

也可以直接点击图例中的指标标签隐藏它，再通过“指标”面板重新打开。

![图表指标设置](docs/screenshots/chart-indicators.png)

![多指标行情图](docs/screenshots/chart-multi-indicator.png)

### 移动端

在手机和窄屏上，侧栏会切换为底部导航；指标卡变为双列，规则行改为可操作的紧凑卡片，事件行改为摘要卡片，事件详情为全屏抽屉，指标设置和试跑弹窗使用贴近底部的移动端弹层。

已在 **390px 手机视图**、**768px 平板视图** 和 **1024px 窄桌面视图** 下通过浏览器 E2E，覆盖横向溢出、底部导航、图表指标面板、事件抽屉、历史回放和规则编辑器堆叠。

| 手机总览 | 手机规则编辑器 |
|---|---|
| ![手机总览](docs/screenshots/mobile-overview.png) | ![手机规则编辑器](docs/screenshots/mobile-editor.png) |

### 专业图表工作台

访问 `/chart?symbol=BTC-USDT-SWAP&timeframe=5m`，或在总览图表点击“专业图表”。

- KLineChart 10.1.0 渲染，支持缩放、平移、十字光标和多 pane。
- 周期：`1m/3m/5m/15m/30m/1H/2H/4H/6H/12H/1D/2D/3D/1W/1M/3M`，以及 `6Hutc/12Hutc/1Dutc/2Dutc/3Dutc/1Wutc/1Mutc/3Mutc`（UTC+0 开盘）。
- 初始 500 根，拖到左侧按 `before` 分页；SSE 推送形成中/已收盘最后一根，失败时降级轮询。
- BOLL / VOL / KDJ / RSI / MACD / MA；每个指标在 pane 左上角显示名称/参数/当前值，主图左上角提供可编辑、可隐藏、可关闭的图例。
- 趋势线、水平线、射线、通道、斐波那契、文字、画笔；按品种/周期持久化。
- Volume Profile：可见范围价格桶、POC、70% Value Area；显示计算状态和 bin 数，支持直接隐藏/恢复。
- CMC 清算侧边指标：在 K 线右侧显示 CMC Hyperliquid Exact 清算价格柱，按杠杆区间分色；关键清算位用虚线标注。数据只在点击图表上的 CMC 刷新按钮时拉取，页面加载只读本机缓存；支持隐藏/恢复。默认“范围:CMC”会把附近 CMC 价位纳入价格轴，避免切换 5m/15m 时上方清算位缺失；可切回“范围:K线”。清算带使用半透明虚化边缘，允许侵入 K 线区域；K 线缩小时会提高最小柱宽，保留微小清算带。
- 规则触发标记：点击打开事件摘要；也可从“触发 N”列表进入。
- PC 使用原生 Fullscreen API；移动端不支持时自动使用等价的 CSS 全屏模式。
- K 线保留：1m 7 天、3m 14 天、5m–30m 90 天、1H–12H 365 天、1D–3M（含 UTC 变体）730 天。当前仓库的 `data/` 位于 `/Volumes/Leo` 扩展盘；批量性能测试默认也写入该扩展盘。

| 专业图表（桌面） | 手机全屏 |
|---|---|
| ![专业图表](docs/screenshots/chart-workspace.png) | ![手机全屏图表](docs/screenshots/chart-fullscreen-mobile.png) |

数据分页、SSE、指标/画线、Volume Profile 和 CMC 清算侧边指标的实现契约见 [实现规范](docs/CHART_WORKSPACE_IMPLEMENTATION_SPEC.md)。

### HyperTracker 清算地图

访问 `/liquidations`；模块直接使用 HyperTracker API：

- 清算热力图：HyperTracker `liquidation-heatmap` 导出；价格桶用纵向柱展示，另叠加多头/空头累计清算面积。
- 币种 OI 历史：HyperTracker `position-metrics/coin/{coin}`，默认最近 30 天，并叠加 Hyperliquid 1D 日交易量柱。
- 分图表刷新：热力图、OI/成交量各有独立按钮；页面不会自动轮询。
- 缓存判断：热力图和 OI 先检查 HyperTracker 状态更新时间，云端未更新时不调用数据接口；日交易量有独立的 10 分钟缓存。
- 图表交互：ECharts `dataZoom` 支持滚轮/触控缩放、拖拽和滑块；清算图为纵向价格轴，OI 图为双 Y 轴（OI / 日交易量）。

HyperTracker 状态约每 **25–30 分钟**更新一次，热力图是估算数据，不是交易所逐仓位精确清算价。热力图价格桶没有直接多空字段，页面按当前 Hyperliquid 标记价把下方桶归为多头、上方桶归为空头，并在页面明确标注。

配置：

```bash
HYPERTRACKER_API_KEY=...
HYPERTRACKER_BASE_URL=https://ht-api.coinmarketman.com
HYPERTRACKER_COINS=ETH,SOL,BTC
```

API Key 只由服务端读取，不会回传浏览器。没有配置 Key 时页面显示接入说明，不生成假数据。每个图表独立刷新，尽量减少 HyperTracker API 调用；免费额度、价格桶粒度和字段以 HyperTracker 文档为准。

### CMC 清算地图

`/liquidations` 页面把独立的 **CMC 清算地图** 作为第一个主图，HyperTracker 估算热力图和 OI/成交量作为下方补充：

- 数据来自 CoinMarketCap 的 Hyperliquid Exact 清算地图接口，包含真实仓位清算价、杠杆、方向、累计值和关键位。
- 只在点击“刷新 CMC”时由服务端拉取；页面加载只读取本机 SQLite 缓存，不自动请求。
- 当前支持 ETH、SOL、BTC；通过页面顶部品种选择器切换，默认 ETH。
- 图表按 CMC 风格显示：
  - 按 1x–4x、5x–9x、10x–24x、25x–49x 杠杆区间分色的价格柱。
  - 多头/空头累计清算面积。
  - 当前价虚线、关键清算位、最大磁吸区、上下方清算量。
- 交互支持滚轮/触控缩放、左右拖动、图例开关和滑块；不会上下拖动。

CMC 的 Exact 模式与 HyperTracker 估算热力图不是同一数据口径：CMC 是链上逐仓位的真实清算价，HyperTracker 是估算价格桶。两个模块同时保留，便于对照，也不把两者数值混在一起。

## 规则语义

### 触发

所有条件默认在各自周期最近一根**已收盘** K 线上计算。整条规则从 false 变为 true 时产生一次触发；持续满足不会重复触发。

```text
15m KDJ J >= 90
15m BB 中轨斜率 > 0 AND 5m 最低价 <= 5m BB 下轨
5m MACD 柱 > 0 AND 5m 成交量 >= 20 根均量 × 2
```

“触及下轨”的默认口径是 `low <= lower`，包含影线；也可以改为收盘价口径。

“并且”表示同一评估时刻都成立，**不是**“A 发生后 N 根内 B 发生”的序列条件。

固定阈值支持任意有限负数和小数（例如 `-1.25`、`0.5`）。前端输入框保留中间编辑状态（`-`、`1.`、`.5`），失焦后才规范化；服务端只要求是有限数字，不把负值当作非法值。

### 美股非交易日过滤

每条规则可以独立开启“过滤美股非交易日”：

- 使用 `America/New_York` 日历判断周末和 NYSE/Nasdaq 全休市日。
- 覆盖新年、MLK、总统日、耶稣受难日、阵亡将士纪念日、Juneteenth（2022 起）、独立日、劳动节、感恩节、圣诞节，以及已记录的历史临时休市。
- 早收盘日仍视为交易日；不按美股盘中交易时段过滤。
- 过滤发生在**新信号生成**阶段：休市日仍持续评估并更新规则状态，但不产生事件/通知；恢复交易后不会补发休市期间积累的旧信号。
- 已存在的历史事件、重复投递和回放记录不被删除。

### 多周期

每个条件读取自己的最新已收盘 K 线。多周期同时收盘时合并评估；任一被引用周期数据过期或缺口时，整条规则暂停判断。

### 盘中触发

可逐规则开启。盘中模式使用当前未收盘 K 线，指标会随价格变化重绘；消息会标注“盘中、可能失效”。运行期间每个最短周期最多产生一个事件，收盘后更新“收盘是否确认”。

### 启动、编辑、断线

- 启动、规则启用、规则编辑后都会重建基线，不补发旧信号。
- 行情断线/缺口恢复后重建基线，不补发断线期间信号。
- 冷却时间在重启后保留。

### 布林中线拐点信号

条件编辑器中的“布林中线拐点”是独立指标组，提供四个 0/1 序列：

- 中线见顶预警：预测布林中线在未来 τ 根内见顶。
- 中线见底预警：预测布林中线在未来 τ 根内见底。
- 中线见顶确认：中线斜率已向下穿过死区。
- 中线见底确认：中线斜率已向上穿过死区。

检测器移植自曲率法：中线导数、EWMA 波动率、稳健 z、减速强度、τ/剩余空间、波动率分位、斜率死区和滞回冷却。默认参数为 `SMA20 / 减速窗口 12 / z 门槛 1.0 / 标准化窗口 500`，编辑器中可调整。标准条件写为“中线见顶预警 ≥ 1”。

该指标只使用已收盘 K 线；盘中模式不会用形成中的 K 线产生该信号。它预测的是**布林中线拐点**，不是价格涨跌方向。

### 命中率低时怎么处理

这类信号的低命中率不是靠放宽参数能解决的，按研究结论应这样使用：

- **周期选 5m 或 15m**。1m 噪声高；1H 及以上样本稀疏、提升衰减，不建议使用。
- **当状态过滤器，而非入场信号**。它不提供价格方向；单独用它做多空，价格跟进的统计结果不显著。
- **提高门槛，而不是放宽死区**。命中率偏低时把触发门槛从 1.0 提到 1.5，可减少约一半信号；不要降低斜率死区。
- **多周期过滤**。优先“15m 拐点预警 + 5m 中轨方向一致”。规则模板中已提供“15m 拐点 + 5m 方向过滤”。
- **确认信号只用于滞后确认**。确认数量远多于预警，且更滞后；不要把它当提前信号。
- 研究结论显示：中线拐点提升约 2.6–3.5 倍，但价格方向 t 值不显著；请把命中率理解为“中线拐点命中”，不要用价格涨跌来评价。
- 冷启动会更慢：实时缓存现在至少保留 650 根，满足 `z=500 + warmup=150` 的稳定预热要求。

如果刚升级后暂时没有信号，先等待至少 650 根 K 线完成预热；这不是参数失效。

### 试跑

试跑使用历史已收盘 K 线按相同公式回放，统计触发次数，不计算盈亏、不发送通知、不写正式事件。历史盘中路径无法精确还原，因此按收盘口径模拟。

### 历史回放

保存规则后，可以从规则列表的“历史回放”按钮或编辑页顶部进入独立回放页：

- 首次进入自动回放最近 7 天；之后直接载入最近一次已保存结果，不会重复计算。
- 可在 K 线工具栏内切换 24 个图表周期；周期切换只改变图表视图，不重复计算信号；点击“运行并保存”时按当前图表周期写入新快照。
- 可切换品种和 7/14/30 天预设窗口；1m/3m 规则选择更长窗口时会自动走异步分批，不再静默缩短回 7 天。也可选择自定义日期区间和每日时段；默认自定义为最近 7 天、全天。
- 每次“运行并保存”都会写入一条本机回放记录，可在“已保存回放”中切换；刷新页面默认载入最近结果。
- 自定义日期/时段回放走异步任务：按 OKX 限流分批拉取并写入本地 SQLite，页面显示阶段、预估耗时和已用时间；刷新页面可恢复处理中任务，完成后自动载入。
- 规则被编辑后（版本号变化），回放页不会复用旧版本缓存，而是自动按新规则运行并保存新结果；旧版本结果仍保留在历史记录中。
- 回放页使用与「专业图表」相同的 KLineChart 工作台，支持指标、Volume Profile、画线、缩放、截图和全屏；指标参数可编辑并保存在本机。
- 图表加载完整回放日期区间，信号点使用高亮洋红/琥珀色标记、光环、竖线和 `#编号`，对应下方触发清单；触发较多时只显示标记点。
- 鼠标悬浮信号点显示规则、时间、触发价、品种、触发模式与条件快照；点击信号点或清单行可在两者之间定位。
- 触发清单展示通知时间、触发价、触发模式，以及每条条件在触发时的周期、指标、比较符和实际值。
- 行情本地优先：先读取 SQLite 中已保存的 K 线，只对缺失区间调用 OKX 增量补齐；补齐后再次回放不会重复请求。
- 页面显示数据来源（本地缓存 / 本地+增量 / 远程补全）、本地根数、增量根数和覆盖率。内部缺口会阻止运行；仅首尾历史不足时允许在连续可用区间回放并明确提示覆盖率。
- 回放复用线上规则的指标与表达式实现；只读已收盘 K 线，不发送通知、不写入正式事件。
- 信号点支持勾选批量、单点仓位计算或全选复利；仓位计算使用信号周期后续 K 线模拟止盈/止损。批量模式保持单仓位顺序复利：若下一选中信号在当前持仓止盈/止损前出现，该信号直接跳过，不强制平仓，也不会在之后补开仓。
- 单次最多保存 500 条触发快照，超出时页面会明确提示。

![历史回放](docs/screenshots/rule-replay.png)

手机端：[历史回放移动端截图](docs/screenshots/rule-replay-mobile.png)

信号悬浮详情：[查看截图](docs/screenshots/replay-signal-hover.png)

### 仓位计算器

在单次回放中，点击 K 线信号标记、清单中的计算器图标，或勾选多条信号后点击“仓位计算”打开。

- 输入本金、方向、杠杆倍数、单边手续费率、单边滑点和可选的止盈/止损；止盈止损均支持固定价格、价格比例（相对开仓价）、指标值和保证金收益率（净盈亏 / 当前仓位保证金）。
- 单笔结果展示交易品种、方向/杠杆、保证金模式、开仓/平仓时间、持仓时长、开仓/平仓价、数量、名义价值、初始保证金、维持保证金/资金费（未计）、止盈/止损/估算强平价、退出原因、开/平仓手续费拆分、总手续费、毛/净盈亏、保证金收益率、名义收益率、盈亏比和权益前后。
- 批量模式按信号时间顺序使用当前权益复利，**仅开仓时当前没有持仓的信号**；若下一信号在当前持仓退出前出现，会跳过该信号并在结果中列出“重叠跳过”，不会强制平仓或延后补开。
- 编辑参数不会自动发起请求；修改本金、方向、杠杆、止盈止损后点击“开始计算”，结果基于当前参数生成。修改参数会立即使旧结果失效；结果头部显示本次计算时间和参数快照，便于确认不是旧缓存。
- 仓位计算前会先分批补齐信号周期缺失 K 线并校验连续性；数据仍不完整时拒绝计算，避免用缺口数据产生虚假止盈/强平结果。
- 每次成功的仓位计算保存配置、选中点位和结果；相同回放 + 相同点位 + 相同参数直接复用缓存，历史记录可在回放页“仓位历史”中查看。
- 使用信号周期后续已收盘 K 线模拟；同一根 K 线同时触及止盈和止损时按止损优先，跳空按开盘价成交。未设置止盈/止损时按区间最后一根收盘价估算。
- 公式：数量 = 本金 × 杠杆 ÷ 开仓价；净收益 = 方向 × (平仓价 − 开仓价) × 数量 − 双边手续费；开平仓均计入滑点。止损/止盈比例是**价格变动百分比**，不是保证金亏损百分比。逐仓 40x 的估算强平距离约为 2.5%，25% 价格止损会先被强平；参数区会在计算前显示强平距离与止损是否可执行。保证金收益率止损若低于开仓+平仓的手续费/滑点成本，会在开仓时就已经超过止损线，系统会明确拒绝并提示最低可行收益率。未计资金费率、维持保证金和手续费等级差异，结果不是实盘成交承诺。

![仓位计算器](docs/screenshots/replay-position-calculator.png)

![批量仓位表格](docs/screenshots/replay-position-batch.png)

### 回放数据一致性

回放使用与线上规则相同的指标和表达式实现，但行情来源优先走本地缓存：

1. 以 K 线开盘时间对齐回放起点，只读取 `confirm=1` 的已收盘 K 线；不把当前形成中的 K 线纳入回放。
2. 先查询 SQLite `candles` 中的目标区间；区间完整时不请求 OKX。
3. 找出缺失的连续区间，只对缺失区间调用历史接口，写入后再重新查询数据库，避免把远程返回的顺序或重复数据直接交给评估器。
4. 远程数据只 upsert 已确认 K 线，按开盘时间去重；不会用未收盘快照覆盖已确认数据。
5. **内部缺口直接拒绝运行**，避免指标跨缺口计算造成错误信号；预设窗口仅允许历史深度不足导致的起始/末尾缺失，并显示覆盖率与未覆盖根数；自定义时段额外要求完整区间（仅允许当前最后一根延迟）。
6. 每次回放保存数据来源、本地根数、增量根数、覆盖率和缺口数量，便于复核和对比。
7. 图表周期与规则评估周期解耦：例如 5m 规则可以选择 15m 图表，页面会同时显示“图表 15m / 规则 5m”。1m/3m 规则选择超过历史便捷上限的预设窗口时会自动切换到异步分批任务，避免静默缩短窗口。
8. 自定义日期区间按所选时区的自然日计算；每日时段按同一时区筛选信号，状态仍持续更新，跨时段不会补发旧信号。自定义回放要求所选区间 K 线完整（仅允许当前最后一根因交易所延迟暂缺），历史和图表周期都写入 SQLite。
9. 结果快照保存完整 K 线和触发条件；同一结果刷新页面直接读取，不重复请求或计算。

测试覆盖完整本地复用、起始缺口、末尾缺口、内部缺口、内部缺口联网补齐、二次运行零请求，以及保存记录的读取与图表周期切换。

## 架构

```mermaid
flowchart LR
  OKX[OKX Public REST/WS] --> Market[MarketService]
  Market --> Store[(SQLite)]
  Store --> Engine[RuleEngine]
  Market --> Engine
  Engine --> Evaluator[Indicator + Rule Evaluator]
  Evaluator --> Engine
  Engine --> Outbox[(Delivery Outbox)]
  Outbox --> Worker[DeliveryWorker]
  Worker --> Discord[Discord Webhook]
  Worker --> PushPlus[WeChat PushPlus]
  Fastify[Fastify API] --> Store
  Fastify --> Engine
  React[React UI] --> Fastify
  Fastify --> SSE[SSE refresh]
  SSE --> React
```

关键设计：

- **单一评估器**：规则试跑和线上判断共用同一套指标/表达式实现，避免“试跑和实盘不一致”。
- **本地优先**：SQLite WAL 存储规则、状态、事件、投递、K 线和设置。
- **可恢复**：启动和断线后重新基线；事件写入使用唯一键去重。
- **可解释**：通知使用事件快照，不依赖当前规则内容。
- **失败可观察**：投递状态、HTTP 次数、最近错误、行情 pair 健康度都可在 UI/诊断中看到。

更完整的需求、交互和边界条件见 [设计文档](docs/DESIGN.md)。

## 配置

![设置页](docs/screenshots/settings.png)

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 应用监听地址；Docker 内为 `0.0.0.0` |
| `BIND_HOST` | `127.0.0.1` | 仅 Docker Compose：宿主机发布接口；`0.0.0.0` 允许可信局域网访问 |
| `PORT` | `8787` | HTTP 端口 |
| `DATA_DIR` | `./data` | SQLite 数据目录 |
| `APP_BASE_URL` | `http://127.0.0.1:8787` | 诊断/日志中的基础地址 |
| `OKX_REST_BASE` | `https://openapi.okx.com` | OKX 公共 REST |
| `OKX_WS_URL` | `wss://ws.okx.com/ws/v5/business` | OKX 业务 WebSocket |
| `PROXY_URL` | 空 | 可选 HTTP 代理，REST/WS 共用 |
| `NOTIFICATION_CHANNEL` | `discord` | 首次启动的默认通知渠道：`discord` / `pushplus` |
| `DISCORD_WEBHOOK_URL` | 空 | 首次启动的可选初始 Discord Webhook |
| `PUSHPLUS_TOKEN` | 空 | 首次启动的可选 PushPlus Token |
| `PUSHPLUS_TOPIC` | 空 | 可选 PushPlus 群组编码 |
| `HYPERTRACKER_API_KEY` | 空 | HyperTracker 服务端 API Key；空=清算模块显示未配置 |
| `HYPERTRACKER_BASE_URL` | `https://ht-api.coinmarketman.com` | HyperTracker API 基地址 |
| `HYPERTRACKER_COINS` | `ETH,SOL,BTC` | 清算地图可选品种及顺序 |
| `TZ` | `Asia/Shanghai` | 日志/显示时区 |
| `LOG_LEVEL` | `info` | Fastify 日志级别 |

`DISCORD_WEBHOOK_URL`、`PUSHPLUS_TOKEN` 和 `NOTIFICATION_CHANNEL` 只在数据库中尚无配置时作为初始值；之后以 UI 保存的设置为准。

### 设置页

- 通知渠道选择：Discord / 微信 PushPlus
- Discord Webhook、PushPlus Token 与测试消息
- PushPlus 群组编码（topic，可选）
- HTTP 代理与 Discord 复用开关
- OKX 连通性测试
- 事件保留天数
- 新建规则默认冷却
- 运行诊断、行情订阅、投递队列、最近错误

### 数据保留

- 事件默认保留 90 天，可配置。
- `1m` K 线缓存 7 天、`3m` 14 天、`5m–30m` 90 天、`1H–4H` 365 天、`1D` 730 天。
- 大数据/性能基准：`npm run chart:perf`，默认写入 `/Volumes/Leo/market-sentinel-chart-perf` 并在结束后清理；可用 `CHART_PERF_DIR` 覆盖。
- 删除规则为归档，不物理删除历史事件。
- 历史回放记录保存在本机 SQLite，暂不自动清理；每条记录包含当时的规则版本和 K 线结果快照。
- 备份：停止服务后复制 `data/`；恢复时放回后启动。

## 通知渠道

当前版本同一时间只向一个渠道发送，可在设置页随时切换；每条事件会保存触发时的渠道，切换不会把已排队事件改投到另一个渠道。

### Discord

1. 在 Discord 频道设置中创建 Webhook。
2. 设置 → 通知渠道选择 Discord，粘贴 Webhook URL 并保存。
3. 点击“发送测试消息”。

Webhook 只接受 Discord 官方 HTTPS 域名，保存后只显示掩码。

### 微信 PushPlus

1. 打开 [PushPlus](https://www.pushplus.plus/) 并使用微信扫码登录，复制 Token。
2. 设置 → 通知渠道选择“微信 PushPlus”，填写 Token；如果使用群组推送，再填写 topic。
3. 保存后点击“发送测试消息”，确认微信收到消息。

PushPlus 使用固定官方端点 `https://www.pushplus.plus/send/`、`txt` 模板和 `channel=wechat`。如果配置了 HTTP 代理，PushPlus 请求会复用该代理。Token 不会出现在 API、日志或诊断中；消息内容由事件快照生成，不包含管理凭据。网络错误、429 和 5xx 会进入重试队列，业务错误会标记为永久失败。PushPlus 的同步 `code=200` 表示请求已受理，最终微信送达以 PushPlus 流水号/微信为准；应用会保存该流水号，并将其记为 `sent`。

## API

完整接口、请求示例和 SSE 格式见 [API 文档](docs/API.md)。

高层接口：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 进程/版本/连接状态 |
| GET | `/api/dashboard` | 总览聚合 |
| GET/POST | `/api/rules` | 规则列表/创建 |
| GET/PUT/DELETE | `/api/rules/:id` | 规则详情/更新/归档 |
| PATCH | `/api/rules/:id/enabled` | 启用/暂停 |
| POST | `/api/rules/validate` | 规则校验 |
| POST | `/api/rules/preview` | 当前条件实时判断 |
| POST | `/api/rules/trial` | 未保存草稿的历史试跑 |
| POST | `/api/rules/:id/trial` | 已保存规则的临时回放 |
| POST | `/api/rules/:id/replays` | 运行并保存一条回放记录 |
| POST | `/api/rules/:id/replays/async` | 创建自定义时段的异步回放任务 |
| GET | `/api/replay-jobs/:id` | 查询异步回放任务 |
| GET | `/api/rules/:id/replay-jobs/active` | 查询规则当前活动任务 |
| GET | `/api/rules/:id/replays` | 回放记录列表 |
| GET | `/api/replays/:id` | 已保存回放详情 |
| GET | `/api/replays/:id/chart-candles` | 按周期加载回放窗口的 K 线视图 |
| POST | `/api/replays/:id/position-calc` | 单笔/批量仓位与复利计算（同参数缓存） |
| GET | `/api/replays/:id/position-calculations` | 仓位计算历史列表 |
| GET | `/api/position-calculations/:id` | 仓位计算历史详情 |
| GET | `/api/events` | 事件列表 |
| GET | `/api/events/:id` | 事件详情 |
| POST | `/api/events/:id/retry` | 手动重发 |
| GET | `/api/candles` | K 线数据 |
| GET | `/api/instruments` | OKX 品种 |
| GET/PUT | `/api/settings` | 配置 |
| POST | `/api/settings/test-okx` | OKX 连通性 |
| GET | `/api/candles` | K 线历史/分页 |
| GET | `/api/candles/stream` | K 线实时 SSE |
| POST | `/api/settings/test-discord` | Discord 测试 |
| POST | `/api/settings/test-pushplus` | PushPlus 测试 |
| GET | `/api/hypertracker/status` | HyperTracker 配置与缓存状态 |
| GET | `/api/hypertracker/snapshot` | 读取本机缓存快照（不请求外部） |
| POST | `/api/hypertracker/refresh` | 按 `section=heatmap/oi` 刷新单个图表 |
| GET | `/api/cmc-liquidation/status` | CMC 清算地图支持状态 |
| GET | `/api/cmc-liquidation/snapshot` | 读取本机 CMC 快照（不请求外部） |
| POST | `/api/cmc-liquidation/refresh` | 手动拉取 CMC 清算地图 |
| GET | `/api/diagnostics` | 诊断 |
| GET | `/api/stream` | SSE 刷新流 |

## 开发

### 技术栈

- Node.js 24、TypeScript、Fastify 5
- React 19、Vite 8、ECharts 6、KLineChart 10
- SQLite（内置 `node:sqlite`，WAL）
- WebSocket `ws`
- Vitest 5、Playwright、Testing Library

### 目录

```text
src/server/       行情、指标、规则引擎、API、Discord/PushPlus 投递、HyperTracker 清算/OI、CMC 清算地图
src/web/          React UI
src/shared/       前后端共享类型、指标公式
tests/unit/       指标/规则/引擎/试跑/前端工具与组件测试
tests/integration/ API、OKX、Discord、PushPlus、历史回放、图表分页/SSE、行情服务、安全
tests/e2e/        Playwright 端到端
docs/             设计、API、截图
docker/           容器入口脚本
```

### 开发约定

- 保持规则试跑与线上评估共用 `src/server/rules/evaluator.ts`。
- 时间统一使用毫秒时间戳；显示时明确时区。
- 不在日志、错误、API 响应中输出 Webhook、PushPlus Token 或代理凭据。
- 修改规则语义时，同步更新设计文档、试跑和测试。
- 新增指标需同时提供参数校验、目录元数据、前端参数控件和公式测试。

### 常用命令

```bash
npm run typecheck
npm test
npm run test:watch
npm run test:e2e
npm run test:all
npm run build
npm run smoke          # 对已运行的实例做无副作用探活
npm run chart:perf     # 20k K 线外部盘性能基准
```

## 测试

当前版本包含：

- **175** 个单元/集成测试（33 个文件）
- **19** 个浏览器 E2E 场景（含自定义异步回放、仓位计算、长名称布局、PushPlus、专业图表、HyperTracker 清算/OI/成交量、PC/移动端全屏和手机 / 平板 / 1024px 断点）
- 加速 3 天行情回放（864 根 5m K 线）
- OKX REST/WS 模拟服务、断线重连、Discord / PushPlus 投递与重试、历史回放/版本缓存失效/自定义时段/异步任务、本地增量补齐、负数/小数阈值、美股交易日过滤、仓位数学/复利/强平、图表分页/SSE、Volume Profile、安全静态资源、Docker 验收

```bash
npm test
npm run test:e2e
npm run smoke
```

E2E 默认使用本机 Google Chrome；在 CI 中使用 Playwright 自带 Chromium：

```bash
npx playwright install --with-deps chromium
PLAYWRIGHT_CHANNEL=bundled npm run test:e2e
```

测试策略、覆盖矩阵、缺陷修复记录和真实容器验收见 [TEST_REPORT.md](TEST_REPORT.md)。

## 部署与运维

### Docker Compose

```yaml
services:
  market-sentinel:
    build: .
    ports:
      - "${BIND_HOST:-127.0.0.1}:8787:8787"
    volumes:
      - ./data:/app/data
    restart: unless-stopped
```

- 容器内以非 root 的 `node` 用户运行应用；入口脚本仅用于数据目录授权。
- 健康检查访问 `/api/health`；只看进程存活，不因 OKX 暂时不可用而反复重启。
- 日志按 10 MB × 5 文件轮转。
- 数据目录使用 0700，数据库文件 0600。

### 代理

在设置页填写 HTTP 代理，例如 `http://127.0.0.1:7890`。REST、WebSocket 和 PushPlus 会使用该代理；Discord 可单独选择是否复用。保存后行情会自动重建并重新基线。

### 故障排查

1. `docker compose logs -f market-sentinel` 查看启动/退出错误。
2. 总览页看行情连接、数据时间和 pair 健康度。
3. 设置页看 OKX、Discord / PushPlus 测试结果、投递队列和最近错误。
4. 规则显示“预热中”说明尚未完成基线；等待下一根 K 线或检查数据。
5. 没有通知时确认：当前通知渠道已配置、规则已启用、条件刚发生边沿、未处于冷却、非旧数据补发。

## 安全

- 默认只绑定 loopback；仅在可信局域网设置 `BIND_HOST=0.0.0.0`，不要将 `8787` 暴露到公网。应用没有登录认证，局域网内任何可达主机都能修改规则和设置。
- 不请求 OKX API Key；只访问公共行情。
- Webhook / PushPlus Token / 代理凭据保存在本地 SQLite，依赖本机账户和磁盘权限。
- Discord Webhook 仅接受官方 HTTPS 域名；PushPlus 使用固定官方 HTTPS 端点。
- 写请求校验 `Origin`/`Host`；跨站表单无法直接调用。
- Discord 消息禁用 mentions；PushPlus 使用纯文本模板。
- 安全静态文件服务：无目录列表、无点文件、无 web root 外读取；设置 CSP 等响应头。
- 已知漏洞披露方式见 [SECURITY.md](SECURITY.md)。

## 项目结构

```text
.
├── src/
│   ├── server/
│   │   ├── alerts/       Discord / PushPlus payload、投递 worker
│   │   ├── hypertracker/ HyperTracker REST 客户端、手动刷新与快照服务
│   │   ├── cmc-liquidation/ CMC 清算地图代理、缓存与刷新服务
│   │   ├── api/          Fastify 路由
│   │   ├── market/       OKX REST/WS、行情服务、数据质量
│   │   ├── rules/        schema、evaluator、engine、summary
│   │   ├── indicators.ts
│   │   ├── store.ts
│   │   └── ...
│   ├── shared/
│   └── web/
├── tests/
├── docs/
│   ├── DESIGN.md
│   ├── API.md
│   └── screenshots/
├── docker/
├── Dockerfile
├── docker-compose.yml
├── README.md
├── SECURITY.md
├── CONTRIBUTING.md
├── CHANGELOG.md
├── LICENSE
└── ...
```

## 路线图

- [ ] 价格层级数据 Provider：订单簿深度、OKX 强平、链上清算/热力图
- [ ] HyperTracker 更多历史导图与 OI 维度
- [ ] 把总览和试跑迁移到 KLineChart 并移除 ECharts
- [ ] 多 Webhook / 按规则路由到不同频道
- [ ] 同时向多个通知渠道发送
- [ ] 规则版本历史与 diff
- [ ] 序列条件（A 后 N 根内 B）
- [ ] 更多交易所与现货/合约统一抽象
- [ ] 更完整的试跑统计（最大回撤/触发分布，不宣称盈利）
- [ ] 发布官方 Docker 镜像与 GHCR
- [ ] 国际化（中/英）

路线图是方向而不是承诺；欢迎在 Issue 中讨论优先级。

## 贡献

欢迎提交 bug、规则语义建议、指标实现和文档改进。开始之前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

快速流程：

```bash
git clone https://github.com/Domingozll/market-sentinel.git
cd market-sentinel
npm ci
npm test
```

- 使用 feature branch。
- 提交前运行 `npm run typecheck`、`npm test`；涉及 UI 时再运行 `npm run test:e2e`。
- 明确说明行为变化、测试覆盖和兼容性影响。
- 不要提交真实 Webhook、代理凭据、数据库或 `data/`。
- 新功能请附带对应测试；行为变更请更新文档。

## 常见问题

### 为什么没有 OKX API Key？

只使用 OKX 公共行情接口，不需要下单权限，也避免保存交易所密钥。

### 为什么规则一直显示“预热中”？

规则需要至少 200 根历史 K 线，并在最新已收盘 K 线上完成一次基线。检查行情订阅是否健康、数据时间是否新鲜。

### 为什么条件满足但没有收到通知？

按边沿触发设计，持续满足不会重复提醒；触发还受冷却、当前通知渠道配置、数据新鲜度和“迟到信号抑制”影响。先看事件页和设置页诊断。

### 支持自动交易吗？

不支持，也不计划在核心里做自动下单。本项目只负责提醒和审计。

### 能多人使用吗？

当前是单用户本地应用，没有账号体系。可以在可信局域网通过 `BIND_HOST=0.0.0.0` 访问，但任何能访问端口的人都能修改设置、Webhook / PushPlus 配置；公网访问必须使用 VPN 或带认证的反向代理。

### 升级会丢数据吗？

正常升级保留 `data/` 即可。破坏性 schema 变更会在 CHANGELOG 中说明；升级前建议备份 `data/`。

## 限制与免责声明

- 单机运行；电脑睡眠、Docker 停止或进程退出时不监控。
- 单一 OKX 数据源；单一通知渠道（Discord 或 PushPlus）。
- v1.0 专业图表不包含订单簿或交易所强平；CMC/HyperTracker 清算数据按页面手动刷新展示。
- 总览和试跑仍使用 ECharts，专业图表页使用 KLineChart；两套图表暂时并存。
- 规则组合是 AND/OR 同时成立，不是序列规则。
- 盘中触发可能重绘；建议默认使用收盘确认。
- 规则试跑不是盈亏回测，不构成策略有效性的证明。
- Discord / PushPlus 网络超时场景存在极小概率重复发送；消息包含事件 ID 便于核对。
- 加密货币市场风险极高。本项目不构成投资建议，使用者自行承担风险。

## 许可证

[MIT](LICENSE) © 2026 Domingozll

## 致谢

- [OKX Public API](https://www.okx.com/docs-v5/)
- [Fastify](https://fastify.dev/)
- [React](https://react.dev/)
- [ECharts](https://echarts.apache.org/)
- [KLineChart](https://github.com/klinecharts/KLineChart)（Apache-2.0，见 [NOTICE](NOTICE)）
- [SQLite](https://www.sqlite.org/)
- [Vitest](https://vitest.dev/) / [Playwright](https://playwright.dev/)
- 所有提交 Issue、规则建议和改进文档的贡献者
