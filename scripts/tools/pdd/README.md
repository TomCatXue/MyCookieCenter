# 拼多多 · 自动捕获 CK 与每日打卡

基于原作者 **TG@ZenMoFiShi** 的 [`ZenmoFeiShi/Qx/pdddk.js`](https://github.com/ZenmoFeiShi/Qx/blob/main/pdddk.js)（上游 `1.0.0`）制作 Loon 插件，当前本地适配版为 `1.0.2`。自动捕获/刷新 CK、查询打卡状态、执行每日打卡、复查积分与通知内容均保留上游业务逻辑；`1.0.1` 将捕获范围收窄到百亿补贴会员积分主页及其活动接口，并补齐页面 Cookie token 同步；`1.0.2` 保留首次获取与 CK 更新通知，同时增加 token 去重，CK 未变化不通知。

## 文件

| 文件 | 说明 |
| :--- | :--- |
| [`loon/PDD.plugin`](../../../loon/PDD.plugin) | Loon 插件配置 |
| [`pdddk.js`](./pdddk.js) | 适配后的业务脚本 |
| [`icons/pdd.jpg`](../../../icons/pdd.jpg) | 拼多多 App Store 官方图标（512×512） |

## 使用

1. 在 Loon 中导入插件：
   `https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/PDD.plugin`
2. 打开拼多多 App，进入 **百亿补贴会员页（打卡页）** 一次，触发页面请求（`tandy_vase.html?__rp_name=xbrand_points_landing`）与 `brand-burberry/bybt_point*` 活动接口后自动捕获登录凭证。
3. 插件每天 **08:18** 自动查询并打卡；成功后等待 1 秒复查积分变化和连续打卡天数。
4. 若通知提示 CK 不完整或已失效，重新打开百亿补贴会员打卡页一次即可刷新。

> 当前脚本只执行每日打卡；遇到打卡抽奖日会跳过，不会自动抽奖。
> 首次捕获会通知一次「CK 获取成功」；已有 CK 的 token 发生变化时通知一次「CK 已更新」；重复进入会员页且 CK 未变化时不会弹窗。
> 打开 App 首页、普通百亿补贴频道（`brand_activity_subsidy.html`）或其他 API 请求不会触发捕获与弹窗。
> 上游将活动页 Cookie 与 `api.pinduoduo.com` Cookie 分桶保存；活动接口只携带 `api_uid` Cookie，用户 Cookie 来自会员主页。仅命中接口未命中主页时可能提示 CK 不完整，请按步骤进入会员主页。

## 捕获内容与行为

- 仅匹配 `https://m.pinduoduo.net/tandy_vase.html` 且查询参数包含 `__rp_name=xbrand_points_landing` 的会员主页，以及该页的 `/api/brand-burberry/bybt_point*` 活动接口；实测 HAR 中普通首页、`brand_activity_subsidy.html`、首页刷新及其他 API 均不会命中。
- 会员主页请求通常只带 Cookie，脚本会从变化的 `PDDAccessToken` Cookie 同步 token；活动接口补充 `accesstoken`、`anti-token`、`pdduid` 与 Referer。
- 从请求头按大小写不敏感方式读取 `cookie`、`accesstoken`、`anti-token`、`user-agent` 与 `referer`，提取 `pdd_user_id`、`pdd_user_uin`、真实 UA 与页面地址。
- 一次进入会员页可能短时间触发 5 次脚本（1 次主页请求 + 4 次初始化活动接口），用于同时获取页面 Cookie 与接口 `accesstoken` / `anti-token`；通知已按 `lastObservedToken` 去重，不会重复弹窗。
- 首次捕获通知「CK 获取成功」；已有 token 真正变化时通知「CK 已更新」；未变化不通知，重复请求不重复弹窗。
- 打卡状态：
  - `can` → 执行 `manual_sign`，随后复查积分与连续打卡天数。
  - `signed` → 通知今日已打卡。
  - `draw` → 通知打卡抽奖日，已跳过，不自动抽奖。
  - 鉴权失败或风控 → 通知对应错误原因，不盲目重试。

## 与上游的适配差异

- 网络请求：`$task.fetch` → Loon `$httpClient.post` `Promise` 包装，同时保留 QX `$task.fetch` 兜底。
- 存储：`$prefs` → Loon `$persistentStore`，保留上游存储键 `PDD_STATE_KEY` 及状态结构。
- 通知：`$notify` → Loon `$notification.post`，保留 QX 兜底与打卡通知文案；捕获通知保留首次获取与 CK 更新两种，并做 token 去重。
- 回环保护：忽略脚本自身发往 `/proxy/api/api` 的请求，避免 Loon 对脚本请求再次触发捕获。
- 设备绑定：移除上游 snippet 中绑定作者个人设备的 `require-devices`。
- 捕获范围：仅保留 `m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing` 与 `api.pinduoduo.com/api/brand-burberry/bybt_point*` 的精确匹配，移除 `mobile.yangkeduo.com` 以及普通 `m.pinduoduo.net` / `api.pinduoduo.com` 全量捕获。
- Cookie token 同步：目标页面请求没有 `accesstoken` 头时，会从变化后的 `PDDAccessToken` Cookie 更新本地 token，避免只依赖活动接口。
- 通知去重：记录 `lastObservedToken`，首次捕获发送一次「CK 获取成功」，后续仅在 token 真正变化且与上次记录不同时发送一次「CK 已更新」；CK 未变化不弹窗。
- 插件层：补齐 Loon 元数据、1 条精确捕获规则与每日 `18 8 * * *` 定时任务；打卡超时设为 90 秒。
- 业务接口、请求载荷、状态判断、风控/鉴权错误码与打卡通知内容未改动；仅调整捕获范围、Cookie token 同步与通知去重。

## 来源与验证

- 原作者：TG@ZenMoFiShi
- 上游脚本：https://github.com/ZenmoFeiShi/Qx/blob/main/pdddk.js
- 上游重写片段：https://github.com/ZenmoFeiShi/Qx/blob/main/docs/qx/pdddk.snippet
- 静态验证：`node --check`、Loon 运行层 mock 回放、插件规则校验与仓库 `node tools/verify.mjs`。
- 真机验证：需在 Loon 中启用 MITM 并进入拼多多百亿补贴会员打卡页完成抓取后验证。
