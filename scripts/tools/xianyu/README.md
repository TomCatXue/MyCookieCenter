# 闲鱼 · 全量净化

适配闲鱼 iOS `7.26.10` – `7.29.50` 的 Loon 去广告与页面精简插件：直接屏蔽开屏、竞价、激励/短剧广告与第三方广告归因上报，同时通过 5 个直观开关分层精简首页、个人页、搜索与推荐内容。

## 覆盖范围

### 1. 常驻硬屏蔽（无开关，直接删除/拦截）

- **开屏与竞价广告**：`mtop.taobao.idlecommerce.splash.ads`、`splash.async.ads`、`adx.bid`、`amdc/mobileDispatch`
- **激励与短剧广告**：`mtop.taobao.idlecommerce.game.iaa.ads`、`mtop.taobao.idle.play.ad.event.push`，以及 OneDJX 短剧/激励视频域名（`ssp.iytcdn.com`、`pre-ssp.iytcdn.com`）
- **第三方广告 SDK 与归因上报**：
  - BeiZi / AdPlus（`ad-scope.com.cn`、`beizi.biz`）
  - 阿里妈妈 Tanx 与穿山甲埋点（`df.tanx.com`、`ifs.tanx.com`、`ef-dongfeng.tanx.com`、`click.tanx.com`、`mon.snssdk.com`、`mon*.toutiao*.com`）
  - 优酷广告与阿里妈妈直出视频（`iyes.youku.com`、`mama_searchad_algo_upload`、`alimama_tuijian`）
  - 纯 MTOP 广告曝光/点击/结算接口（`mtop.idle.ad.*`、`mtop.o2o.ad.*`、`mtop.ali.ad.settle.*`、`mtop.alimama.*`）
- **个人页底部娱乐/闲鱼币等无关模块**：已设置为**常驻直接删除（不设开关）**，包含实抓 `card2026`（`render: "Basic_Native_my_community"`，内含闲鱼游戏、闲鱼币、神奇鱼塘、现金签到、邀好友赚钱、免费短剧、公益宝贝、闲鱼给物社等）、`card2025`、`recycle202511`、`my_fy26_recycle`、`my_fy26_community`、`fish_my_banner*`、`fish_my_player_card` 等，保留头部用户信息、我的交易与常用工具。
- **信息流/搜索/页面内明确硬广**：即使关闭对应的精简开关，脚本仍会过滤携带 `idle_ad_*`、`isAliMaMaAD`、`advert`、`fish_home_advertise_card`、`fish_local_advertise_card`、`detail_recommend_ad_card` 等硬广标记的卡片

### 2. 分层精简开关

| 开关名 | 默认值 | 作用范围与接口 |
| :--- | :--- | :--- |
| `HideHomeTabs` | `true` | 精简首页顶部频道（`circle.list`、`tabentry`），清理 `nextfresh.homeTopList`，仅保留主导航/推荐与关注/回收频道 |
| `CleanHomeFeed` | `true` | 清理首页信息流运营位与悬浮胶囊：过滤推广卡、`widgetReturnDO` / `bannerReturnDO`、`user.strategy.(list\|get\|report)`、`widget.refresh.get` 与 `awesome.get` / `whale.modulet` 横幅（保留金刚位等功能区与普通商品卡） |
| `CleanPersonalPage` | `true` | 清理个人页（`mtop.idle.(user\|seller).page.my.adapter`）中其余商店邀请、活动卡片及 `ability` 能力标记（含触发底部「猜你喜欢」的 `"feeds"` 字符串，闲鱼游戏、闲鱼币等底部模块已升级为常驻直接删除），保留核心交易与常用工具 |
| `CleanSearchPromos` | `true` | 清理搜索栏底纹热词与激活词（`search.shade`、`ai.search.shade`、`detailpage.search.shade`、`trend.search.shade`、`safari.shade.get`、`item.search.activate`），以及搜索结果中的分类选择卡、SPU 行情卡、活动/红包/NPS 卡、`topList` 与 `resultPrefixBar` |
| `CleanExtraPromos` | `true` | 清理关注页（`myattention`、`follow.often.visit`、`follow.*feed.list`）、同城页（`local.home*`、`flow.plat.section`、`near.by.corner.info`、`nextnearby`）、详情/个人页底部推荐流（`item.recommend.list`、`item.buy.(feeds\|tab)` 整块清空 `data`/回空 `{}` 避免残留「猜你喜欢」标题）及消息流中的推广会话（`sessionType=25`） |

## 安装方式

- **Loon**：直接导入 [XianYu.plugin](../../../loon/XianYu.plugin)，首次启用后在插件参数中按需切换上述 5 个开关。
- **其他客户端**：脚本本体位于 [xianyu.js](./xianyu.js)，支持 `$argument` 对象与 `$persistentStore` 键值读取（可在 Surge / Quantumult X / Stash 中通过持久化参数覆盖 `HideHomeTabs` 等 5 个布尔键，或将硬屏蔽域名与 `request` 重写规则按对应语法迁移）。

## 边界说明

- 由于激励广告与短剧 SDK 已被直接屏蔽，App 内依赖广告观看发奖的小游戏任务、激励领币与短剧激励链路会同步失效；若需完整使用激励任务，需临时关闭插件规则。
- 搜索广告视频（`video-sh.cloudvideocdn.taobao.com/mama_searchad_algo_upload/`）与 H5 回收推荐视频均在请求阶段拦截，部分瀑布流占位在弱网下可能出现极短暂闪烁，不影响正常商品浏览。
- 不拦截 `mazu.m.qq.com` 或支付宝路由（`amdc.alipay.com`），避免影响 QQ 快捷登录与订单支付流程。
