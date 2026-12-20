# 美团（去广告精简流畅版）

基于 `nono`（[Xiang-0925/Loon-Plugins](https://github.com/Xiang-0925/Loon-Plugins)）原版精简稳定版重构优化，保持同等去广告范围，重点解决高频 `REJECT` 降级与同步等待上游造成的卡顿。

- **插件**：[`loon/Meituan.plugin`](../../../loon/Meituan.plugin)
- **脚本**：[`meituan.js`](./meituan.js)（仅用于酒旅首页 POST 请求体前置判断；原 `meituan-travel-trim.js` 已内联为原生 `response.json.jq`）

## 主要优化

1. **防止 `REJECT` 自动降级为 `REJECT-DROP`**：全部拦截策略改为 `REJECT-NO-DROP`，避免短时高频命中后变成静默丢包，减少美团 Shark / HTTPDNS 回退前的干等。
2. **精确域名与 QUIC 分协议拦截**：
   - 将 HAR 实测高频出现的 `mquic-mt.meituan.com` 前置为精确 `DOMAIN` 规则，保留 `DOMAIN-KEYWORD,mquic-` 兜底（Loon `3.5.3 (1008)+` 可改用 `DOMAIN-WILDCARD`）。
   - 新增 `AND,((DOMAIN,w-quic.meituan.net),(PROTOCOL,QUIC)),REJECT-NO-DROP` 与 `s3plus-quic.meituan.net` 的仅 QUIC 拦截，不误伤同域名 HTTPS/TCP CDN。
   - 新增 `DOMAIN,mads.meituan.com,REJECT-NO-DROP` 屏蔽外卖广告日志上报。
3. **无业务数据接口前置秒回**：
   - `startupPicture`（开屏图）、`shoppingCartEntry`（购物车顶栏）、`gwc_feed1_2265` / `personalcenter_2154`（购物车与我的页推荐流）、`defaultword`（搜索默认词）由 `response.json.jq` 改为 `response.body.mock("json", ..., 200)`，结构与美团 iOS `12.71.402` 实测响应一致，在发往上游前直接返回。
   - 酒旅 `adBanner`、`queryTrafficDiscountInfo`、`bottom-bar/assist` 由返回纯文本的 `reject(200, "...")` 改为 `response.body.mock("json", ..., 200)`，修正 `Content-Type: application/json`。
4. **移除响应端外部 JS 脚本**：`meituan-travel-trim.js` 改为内置原生 `response.json.jq`，请求端 `meituan.js` 移除 3 条死分支并限定 `POST` 触发；所有 `response.json.jq` 补全 `${response.status} == 200` 守卫与安全可选操作符 `?`。
5. **精简 `[MitM]`**：移除已在 `[Rule]` 直接拒绝且无重写规则的 `httpdns.meituan.com` 与 `httpdnsmultiapi.meituan.com`，仅保留 6 个必要业务域名。

## 审核备注（未默认激进拦截项）

- **`*.d.meituan.net`（`fe_perf` 前端性能日志）**：实测 59 秒内共 118 次上报（约 986 KB），其中 28 次超时（10–59s）。因其请求环境带 `journalMode: "wal"`（本地 SQLite 持久队列），直接用 `TCP RST`/`404` 阻断可能导致 SDK 在 20 个分片域名间反复重试，故未默认开启。
- **`wmapi-mt.meituan.com` / `aop.meituan.com` 悬浮活动位**：抓包中可见 `aop.meituan.com/api/entry/indexLayer`、`wmapi-mt.meituan.com/mtapi/v6/home/(topbuoy|sidebar|bottom/resources)` 及 `mtapi/dsp/getwindows`，但这两个域名同时承载大量核心外卖数据与布局模板，加入 `[MitM]` 会显著增加 TLS 解密量，故未默认纳入。
- **第三方公共 HTTPDNS**：美团启动时会一并请求 `resolvers-cn.httpdns.aliyuncs.com`（账号 `185740`）与 `httpdns.baidubce.com`（账号 `123697`）。为避免跨 App 副作用，本插件不写入这两条公共域名；若主配置未屏蔽 HTTPDNS，请自行按需在主配置处理。

## 真机验证清单

1. 推送本仓库改动至 GitHub `main` 后（或本地同时部署插件与 `meituan.js`），在 Loon 导入并启用 `Meituan.plugin`；
2. 分别对比 Loon 主配置 `[General]` 中 `domain-reject-mode = DNS`（配合 `dns-reject-mode = LOOPBACKIP`）与 `domain-reject-mode = Request` 下，稳态请求的 `m-shark-traceid` 等待是否缩短；
3. 逐页检查开屏、首页、底栏（无视频/小团）、购物车（无顶栏与推荐流）、我的页（无钱包/工具栏）、搜索默认词与热词、酒店/机票/火车页（仅留搜索框且推荐大包被前置秒空）；
4. 若任一前置 `response.body.mock` 接口在新版美团触发重试或 UI 异常，将该行回退为原版 `response.json.jq` 即可；整体异常时关闭插件开关即可恢复直连。
