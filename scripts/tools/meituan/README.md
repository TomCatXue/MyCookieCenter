# 美团（去广告精简流畅版）

基于 `nono`（[Xiang-0925/Loon-Plugins](https://github.com/Xiang-0925/Loon-Plugins)）原版精简稳定版重构优化，并结合美团 iOS `12.71.402` 多轮 HAR 抓包持续调优，在保持去广告效果的同时优先压低请求延迟与渲染开销。

- **插件**：[`loon/Meituan.plugin`](../../../loon/Meituan.plugin)（`v1.2.0`）
- **架构**：纯原生 `[Rule]` + `[Rewrite]`（前置 `response.body.mock` + 原生 `response.json.jq`），**零 JS 脚本运行开销**（已移除 `meituan.js` 与 `apihotel.meituan.com` MitM）。

## 插件开关

| 开关 | 默认 | 说明 |
| :--- | :---: | :--- |
| `CleanBikeAds` | 开 | 前置秒回 `bike.meituan.com/api/v3/recommend/home/v3`（清空「回归用户专享福利」卖卡大卡与下方广平/引流广告）与 `ads-hermes/dataflow/ack`；保留扫车核心、禁停区公告、特惠购卡/调研有礼与卡券页「福利领卡」 |
| `DisableSharkConfig` | 开 | 改写外卖/单车/MSC 服务端下发的 `shark_switch`、`enableShark`、`mmpRequestShark`、`disAbleXXShark`（不碰 `h.meituan.com` 的单车开锁 Shark Push）；抓包对比显示 `wmapi-mt.meituan.com` 由 `181` 的 `26/26` 全走 Shark 降至 `183` 的 `10/28`（`18/28` 直连 HTTPS） |

## 变更说明（v1.1.1 → v1.2.0）

1. **完全放行酒店旅行**：移除 `CleanTravelExtras` 开关、全部 13 条 `apihotel.meituan.com` 规则、`[Script]` 段（删除已无引用的 `meituan.js`）以及 `[MitM]` 中的 `apihotel.meituan.com`（以 `183` 抓包计，减少 `89` 次酒旅 TLS 解密与全部酒旅 `jq`/JS 执行）。
2. **开关页精简**：仅保留 `CleanBikeAds` 与 `DisableSharkConfig` 两个实测有效开关，并更新 `DisableSharkConfig` 描述以反映真实对比数据。
3. **保留非酒旅去广告与 Shark 边界说明**：抓包证实 `apimobile.meituan.com`（`43/43`）、`feedguess.meituan.com`（`8/8`）、`mop.meituan.com`（`15/15`）、`mt-personalcenter.meituan.com`（`2/2`）、`assistify.meituan.com`（`2/2`）仍全部复用同一组 Shark 域名/IP；若放开 Shark 拦截，上述非酒旅去广告规则将全部失效，因此 `[Rule]` 继续保留 `REJECT-NO-DROP` 拦截。
4. **已知取舍**：由于美团共享同一套 Shark 通道且 Loon `[Rule]` 无法按业务域名放开 Shark，酒店/机票/火车接口本身虽已彻底脱离 MitM 与改写，但仍可能出现客户端原生 Shark 回退等待（稳态约 `~1.4s`）。若需进一步测试，可在 Loon `[General]` 对比 `domain-reject-mode = DNS`（配合 `dns-reject-mode = LOOPBACKIP`）与默认 `Request` 模式。

## 审核备注（刻意不拦项）

- **单车保留项**：不改动 `appLaunchConfig`（保留「特惠购卡」「调研有礼」）、不改动 `bikemarketing/sale/listGoods`（保留卡券页「福利领卡」标签与 SKU）、不改动 `ads-hermes/resourceList`（保留禁停区公告）、不改动 `h.meituan.com` 的 `ebike-can-use-sharkpush`（开锁/头盔锁状态推送）。
- **防误伤路径**：`api-phx.meituan.com/gis/api/v1/ad/*` 实为城市区划映射而非广告；`*.d.meituan.net` 带 SQLite WAL 持久队列，粗暴拒绝易引起分片轮询重试。
- **第三方公共 HTTPDNS**：`resolvers-cn.httpdns.aliyuncs.com` 与 `httpdns.baidubce.com` 不写入本插件，避免跨 App 影响。

## 真机验证清单

1. 推送本仓库改动至 `main` 后，在 Loon 更新并重新启用 `Meituan.plugin`；
2. **验证酒旅页**：确认酒店/机票/火车/景点/度假接口不再出现在 Loon MitM 解密列表，且页面功能与展示完全原样；
3. **验证核心去广告**：确认开屏、底栏（无视频/小团）、搜索默认词、购物车推荐、我的页营销及单车页福利与下方广告仍正常去除，且扫车/特惠购卡/调研有礼/福利领卡正常；
4. **验证外卖与单车直连**：检查 `wmapi-mt.meituan.com` 与 `bike.meituan.com` 保持低延迟直连（无 `appconfig/update` 长队列等待）。
