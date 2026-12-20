# 美团（去广告精简流畅版）

基于 `nono`（[Xiang-0925/Loon-Plugins](https://github.com/Xiang-0925/Loon-Plugins)）原版精简稳定版重构优化，并结合美团 iOS `12.71.402` 多轮全量 HAR 抓包持续调优，在保持去广告效果的同时优先压低请求延迟与渲染开销。

- **插件**：[`loon/Meituan.plugin`](../../../loon/Meituan.plugin)（`v1.1.1`）
- **脚本**：[`meituan.js`](./meituan.js)（仅用于酒店/机票/火车票首页 POST 请求体前置判断；景点游玩与旅游度假 `/channel/homepage/travel` 完全放行不干预；响应裁剪全部内联为原生 `response.json.jq`）

## 插件开关

| 开关 | 默认 | 说明 |
| :--- | :---: | :--- |
| `CleanBikeAds` | 开 | 前置秒回 `bike.meituan.com/api/v3/recommend/home/v3`（清空「回归用户专享福利」卖卡大卡与下方广平/引流广告）与 `ads-hermes/dataflow/ack`；保留扫车核心、禁停区公告、特惠购卡/调研有礼与卡券页「福利领卡」 |
| `CleanTravelExtras` | 开 | 前置秒回问卷/导流/遮罩/`hotelchannel-touch-matrix` REACH 横幅/端智能空包，并清理酒店列表直播插卡与角标（`v1.1.1` 起已放行 `/channel/homepage/travel`，不动景点游玩与旅游度假） |
| `DisableSharkConfig` | 开 | 实验性将服务端下发的 `shark_switch`、`enableShark`、`mmpRequestShark`、`disAbleXXShark` 设为关闭（不碰 `h.meituan.com` 的单车开锁 Shark Push），尝试从源头消除冷启动 `~14s` 队头阻塞与稳态 `0.70/1.41s` Shark 回退等待 |

## 主要优化（v1.0.0 → v1.1.0）

1. **防止 `REJECT` 自动降级为 `REJECT-DROP`**：全部 `[Rule]` 拦截策略改为 `REJECT-NO-DROP`。
2. **精确域名与分协议 QUIC 拦截**：前置 `DOMAIN,mquic-mt.meituan.com` 与 `DOMAIN,mads.meituan.com`，仅按 `PROTOCOL,QUIC` 拦截 `w-quic.meituan.net` 与 `s3plus-quic.meituan.net`。
3. **无业务数据接口前置秒回**：开屏 `startupPicture`、购物车顶栏 `shoppingCartEntry`、推荐流 `gwc_feed1_2265`/`personalcenter_2154`、搜索默认词 `defaultword`、酒旅 `adBanner`/`queryTrafficDiscountInfo`/`bottom-bar/assist`/`adverts/details`/`coverLayer`/`diversion`/`dslData(hotelchannel-touch-matrix)`/`alita`/`endIntelligence`，以及单车首页 `recommend/home/v3` 均在请求发往上游前直接返回 JSON。
4. **移除响应端 JS 脚本**：原 `meituan-travel-trim.js` 已内联为原生 `response.json.jq`；`meituan.js` 仅处理 `accommodation|traffic`，`v1.1.1` 起已移除 `travel`（完全放行景点游玩与旅游度假）。
5. **实验性关闭服务端 Shark 开关**：全量抓包证明，酒店/机票二次打开仍无法秒开的核心原因是被封锁后的 Shark 客户端等待（冷启动队列最高 `14.63s`，稳态 `42/42` 条 `apihotel` 请求均先等 `0.71–1.51s`）。通过 `DisableSharkConfig` 改写服务端下发开关，可真机 A/B 验证是否消除客户端等待；若无明显改善，关闭该开关并从 `[MitM]` 移除 `portal-portm.meituan.com, wmapi-mt.meituan.com, dd.meituan.com` 即可回到最小解密集。

## 审核备注（刻意不拦项）

- **单车保留项**：不改动 `appLaunchConfig`（保留「特惠购卡」「调研有礼」）、不改动 `bikemarketing/sale/listGoods`（保留卡券页「福利领卡」标签与 SKU）、不改动 `ads-hermes/resourceList`（保留禁停区公告）、不改动 `h.meituan.com` 的 `ebike-can-use-sharkpush`（开锁/头盔锁状态推送）。
- **防误伤路径**：`api-phx.meituan.com/gis/api/v1/ad/*` 实为城市区划映射而非广告；`apihotel.meituan.com/channel/nano/gateway` 为多路复用网关；`*.d.meituan.net` 带 SQLite WAL 持久队列，粗暴拒绝易引起分片轮询重试。
- **第三方公共 HTTPDNS**：`resolvers-cn.httpdns.aliyuncs.com` 与 `httpdns.baidubce.com` 不写入本插件，避免跨 App 影响。

## 真机验证清单

1. 推送本仓库改动至 `main` 后，在 Loon 更新并重新启用 `Meituan.plugin`；
2. **验证单车页**：确认「回归用户专享福利」卖卡卡与下方广平/引流广告已消失，同时顶部图标配色正常、附近车辆/停车围栏/扫码开锁/`特惠购卡`/`调研有礼`/`福利领卡` 均正常；
3. **验证酒旅/旅游页**：确认酒店/机票/火车/门票度假页搜索框与入口正常、推荐大包与直播插卡已清除；
4. **验证 `DisableSharkConfig` 加速效果**：杀掉美团进程后**冷启动两次**（让新下发的配置落盘生效），抓一次 30–60 秒 HAR，对比 `m-shark-traceid` 等待是否从 `1.41s / 14s` 显著下降；若无改善或出现异常，关闭 `DisableSharkConfig` 即可回退。
5. 如需回退某个前置 Mock（例如 `coverLayer` 或 `recommend/home/v3`），直接关闭对应开关或将单行改回原 `response.json.jq` 即可。
