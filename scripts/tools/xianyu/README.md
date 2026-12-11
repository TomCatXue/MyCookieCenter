# 闲鱼 · 全量净化

基于闲鱼 `7.29.50 (60796085)` 的 IPA 与两份 HAR 重写，替代上游 `XianYu.lpx` 中已经过期的规则。

## 文件

- Loon 插件：`loon/XianYu.plugin`
- 净化脚本：`scripts/tools/xianyu/xianyu.js`

## 覆盖范围

- 首页顶部频道：兼容 `home.circle.list/2.0`，并处理 `home.tabentry`。
- 首页信息流：删除带 `idle_ad_type`、`idle_ad_cid`、`idleAdTaskId` 或广告模板的卡片，不删除普通商品卡与真实视频卡。
- 个人页：删除店铺邀请、玩加/游戏、推荐卡等推广 section；不再按旧的 `0/1/3` 索引误删业务内容。
- 兼容 7.26.10 个人页 `recycle202511`（闲鱼回收）与 `card2025`（闲鱼币/社区卡片）section。
- 个人页删除 `fish_my_player_card`（“玩在闲鱼”整组，含闲鱼币、鱼塘/神奇鱼塘、赚钱入口），并在工具卡中按精确标题删除“现金签到”“邀好友赚钱”。
- 开屏：拦截 `splash.ads`、`splash.async.ads` 与 `game.iaa.ads`。
- 搜索、同城、关注、消息、商品详情：处理当前仍存在的推荐接口，并过滤新广告字段。
- 融合 RuCu6：补齐出售推荐、我的页面 banner、闲鱼币信息流、H5 搜索页，以及 `amdc.taobao.net` / `amdc.wapa.taobao.com` 备用域名。
- 补齐 RuCu6 剩余项：`search.discover`、顶部频道文字化、搜索 `idlefish_seafood_vote` 投票卡，以及不锁版本的 `search.shade` / `user.strategy.list` 规则。
- `amdc/mobileDispatch`：请求级 URL Rewrite 直接拦截，不依赖 USER-AGENT。
- H5 回收页：拦截 `sBizCode=alimama_tuijian` 的阿里妈妈推荐视频。
- 搜索广告视频：拦截 `video-sh.cloudvideocdn.taobao.com/mama_searchad_algo_upload/` 与 `mamasearchad.cloudvideocdn.taobao.com`。

## 开关

| 参数 | 默认 | 说明 |
|---|---:|---|
| `HideHomeTabs` | 开 | 仅保留关注、推荐，以及首页/回收主导航；关闭后恢复原生频道 |
| `CleanHomeFeed` | 开 | 删除首页信息流广告卡与广告视频 |
| `CleanPersonalPage` | 开 | 删除个人页推广卡，保留交易、工作台、工具等真实 section |
| `CleanExtraPromos` | 开 | 清理同城、搜索、关注、消息和详情页推荐位 |

关闭 `HideHomeTabs` 即可恢复首页全部频道；其余开关可独立关闭。

## 安装

1. Loon 中导入：

```text
https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/XianYu.plugin
```

2. 在插件参数中按需开关，修改后杀掉闲鱼进程再启动。

## 其他客户端

脚本逻辑本身兼容 Surge / Stash / Quantumult X，但本仓库正式分发以 Loon 插件为准。核心响应脚本匹配：

```text
^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/
```

其中需要按页面分别处理：

- `mtop.taobao.idlehome.home.nextfresh`
- `mtop.taobao.idlehome.home.circle.list`
- `mtop.taobao.idlehome.home.tabentry`
- `mtop.idle.user.page.my.adapter`
- `mtop.taobao.idle.local.*`
- `mtop.taobao.idle.item.recommend.list`
- `mtop.taobao.idle.playboy.recommend`
- `mtop.taobao.idlemessage.session.sync`

## 边界

- 第二份 HAR 实际是 `闲鱼币` WebView 页面，不是个人页；本插件只 MITM `acs.m.goofish.com` 与 `g-acs.m.goofish.com`，不伪装修复 H5 页面。
- 融合时没有删除会员等级字段，以保留我们已回退确认的会员皮肤行为；工具箱借钱入口（`toolId=14`）按用户要求已删除。
- 真实推荐接口的返回结构可能随服务端实验变化；真机回归时优先关闭 `CleanExtraPromos`，确认是否由某条推荐规则引起。
- `game.iaa.ads` 被拦截后，游戏中心的激励广告可能不可用，这是“全量去广告”的预期副作用。
