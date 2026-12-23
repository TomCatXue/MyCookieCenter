# Loon 插件

## 去广告、增强与工具

| 插件 | 功能 | 独立业务开关 |
| :--- | :--- | :--- |
| [**ChinaMobile.plugin**](./ChinaMobile.plugin) (v1.0.21) | **中国移动**：净化开屏、首页轮播、专区横幅、和包钱包营销浮层与「我的」弹窗 | HideCarousel 轮播总控及全功能细分开关 |
| [**XianYu.plugin**](./XianYu.plugin) (v1.1.3) | **闲鱼**：去广告与页面净化，直删激励短剧广告，支持 5 项页面精简开关 | `HideHomeTabs` `CleanHomeFeed` `CleanPersonalPage` `CleanSearchPromos` `CleanExtraPromos` |
| [**Meituan.plugin**](./Meituan.plugin) (v1.2.0) | **美团**：去开屏、底栏视频/小团、搜索热词、购物车推荐、我的页营销与单车福利广告；完全放行酒旅（零 JS 纯原生规则）并保留外卖/单车/MSC Shark 降载 (nono 原作) | `CleanBikeAds` `DisableSharkConfig` |
| [`WeReadEnhance.plugin`](./WeReadEnhance.plugin) (v4.2.1) | 微信读书：去广告、去更新弹窗、解除试听限制 | 内置总开关 |
| [**BilibiliFix.plugin**](./BilibiliFix.plugin) (v2.8.7) | **哔哩哔哩 𝕏 (白B专用)**：空降助手、分区修复、扫码登录、画质解锁 | 内置总开关 |
| [`PixivEnhanced.plugin`](./PixivEnhanced.plugin) (v4.5.12) | Pixiv：全页面汉化、AI 漫画翻译、设置中心 | 内置总开关 |
| [`QzoneAdBlock.plugin`](./QzoneAdBlock.plugin) (v1.1.0) | QQ空间：广告与营销内容屏蔽 | 规则型，无需开关 |
| [`GitHubPushTime.plugin`](./GitHubPushTime.plugin) (v1.2.0) | GitHub：星标列表显示最近推送时间 | 内置总开关 |
| [`LoonMonitor.plugin`](./LoonMonitor.plugin) (v1.5.0) | 为 iOS 桌面小组件提供运行状态与流量数据 | 内置总开关 |
| [`PixivAdBlock.plugin`](./PixivAdBlock.plugin) (v1.0.1) | Pixiv：小说广告过滤、图片镜像与 Premium 属性注入 (chaoscard 原作) | 规则型，无需开关 |
| [`PSBC.plugin`](./PSBC.plugin) (v1.0.2) | 邮储银行：屏蔽开屏广告、摇一摇与静态资源拦截 (chaoscard 原作) | 规则型，无需开关 |
| [`Telegram.plugin`](./Telegram.plugin) (v1.1.0) | Telegram 增强：优质 IP 调度防转圈、外部 t.me 链接跳转客户端 (chaoscard 原作) | `t.me_redirect` 客户端选择 |
| [**YouTube_Ad.plugin**](./YouTube_Ad.plugin) (v1.1.1) | **去广告**：广告 / 短片按钮 / 商品 / 竖屏直播尽除；高码率、通勤模式、画中画、字幕机翻俱备 | `autoHd` `jumpAhead` `onTheGo` `translation_enabled` 等 11 项精细开关 |
| [**TencentVideo.plugin**](./TencentVideo.plugin) (v1.6.4) | **全量净化**：开屏 / 前贴 / 中插 / 暂停 / 后贴 / 激励 / VIP 营销尽数移除 | `HideShortDrama` `HideVipTab` `HideGoods` 三个底栏开关；默认隐藏短剧与好物，VIP 会员底栏按需隐藏 |
| [**TestFlightRelay.plugin**](./TestFlightRelay.plugin) (v1.0.1) | **TestFlight 中转**：请求直连上游、定时保活走加载器实时跟随，Loon 原生适配 | 请求直连上游 + 每 5 小时会话刷新 |
| [**Duolingo.plugin**](./Duolingo.plugin) (v3.0.0) | **订阅解锁**：注入 Gold 家庭订阅，解锁免广告 / 无限心 / AI 功能 (j4gm4g 原作) | 规则型，无需开关 |
| [**MiguMusic.plugin**](./MiguMusic.plugin) (v1.0.1) | **去广告**：关闭开屏与运营广告、清空营销位、注入 no_ads 权益、拦截推广 SDK | 规则型，无需开关 |
| [`XczCandle.plugin`](./XczCandle.plugin) (v1.0.0) | 西窗烛：会员标记注入，解锁客户端本地会员分支（ddgksf2013 原作，上游已下架留存版） | 规则型，无需开关 |
| [`APNsProxy.plugin`](./APNsProxy.plugin) (v1.0.0) | APNs 分流：Apple 推送流量走代理，解决大陆网络下 Telegram/WhatsApp 退后台收不到推送（Muse 原作） | 规则型，无需开关 |
| [`DevLoopback.plugin`](./DevLoopback.plugin) (v1.0.0) | 本机开发服务回环：通过 `include-tun` 让 `10.7.0.1/32` 进入 TUN，并以 `IP Rewrite` reflect 回环（bb 原作，上游已下架留存版） | 规则型，无需开关 |

## 签到与自动任务

| 插件 | 功能 | 独立业务开关 |
| :--- | :--- | :--- |
| [**DaiDaiPanel.plugin**](./DaiDaiPanel.plugin) (v1.1.0) | **呆呆面板**：微信读书 / 移动云盘 / 扫描全能王 / 中国电信凭据捕获并自动同步 | `weread` `yundisk` `camscanner` `telecom` |
| [**QQMusic.plugin**](./QQMusic.plugin) (v2.0.3) | **QQ音乐**：自动签到、金币任务领奖与抽奖，抓取登录状态弹窗提示并自动续期；定时任务默认静默 (TG@ZenMoFiShi 原作) | `cronExpression` 定时参数；`notifyTask` 任务通知开关 |
| [**TencentVideoCheckin.plugin**](./TencentVideoCheckin.plugin) (v1.5.0) | **抓取与每日任务**：App 内进会员中心直接抓 Cookie（免小程序/浏览器），自动续期后每日签到领 V力值，并自动抽奖与领券（推送 CDKey）；金币中心自动跑每日登录+抽奖（大转盘/盲盒/老虎机） | `capture` `checkin` `lottery` `coupon` `goldcoin` 五个独立开关 |
| [`camscanner.plugin`](./camscanner.plugin) (v1.6.1) | 扫描全能王：抓取 + 每日签到 | `cookie_capture` `sign_in` |
| [**PDD.plugin**](./PDD.plugin) (v1.0.2) | **拼多多打卡**：进入百亿补贴会员页捕获 CK，首次获取与 CK 更新时通知，每日 08:18 自动打卡领积分 (TG@ZenMoFiShi 原作) | 规则型，无需开关 |

## 使用

Loon → 插件 → 右上角 **+** → 粘贴插件 Raw 地址即可：

```text
https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/DaiDaiPanel.plugin
```

## 本机开发服务回环

- 安装地址：`https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/DevLoopback.plugin`
- 适用版本：Loon `3.5.3 (1007)` 及以上
- 配置内容：`[General]` 写入 `ipv6-vif = off`、`include-tun = 10.7.0.1/32`，`[IP Rewrite]` 写入 `10.7.0.1 = reflect`
- 使用方式：导入并启用插件后重连一次 Loon，使 `10.7.0.1/32` 进入 TUN 并反射回本机
- 来源说明：bb 原作，原仓库 `ios151/Rewrite` 已下架；本仓库留存版与 Wayback 2026-12-13 快照及公开镜像逐字节核对，功能段未改动

## 核心架构：一 App 一脚本与抓取即同步

- **彻底告别机械定时**：完全移除定时 Cron 轮询。推送到呆呆面板采用纯事件驱动机制——在 App 产生网络流量、拦截并识别到凭据发生变化的同一瞬间，立即推送到呆呆面板环境变量，并在系统通知弹窗中直观汇报同步状态（如 `WEREAD_AUTH 已更新入库 (ID: 101)`）。
- **极简规则架构**：每个 App 严格对应一个独立脚本，拒绝长串冗余传参。
- **配置双向自愈**：面板地址、App Key、App Secret 既可在 BoxJS 中配置，也可直接在 Loon 插件参数界面的 `[Argument]` 处填入，首次抓取即自动回写持久化。

## 注意

- 每个插件都带 `#!version` 与分钟级 `#!date`，脚本 URL 带 `?v=` 缓存参数；更新后若未生效，删除插件重新导入。
- `camscanner.plugin` 与 `DaiDaiPanel.plugin` 含相同抓取规则，建议只启用主插件 `DaiDaiPanel.plugin` 即可。
