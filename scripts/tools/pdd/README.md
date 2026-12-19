# 拼多多 · 自动捕获 CK 与每日打卡

基于原作者 **TG@ZenMoFiShi** 的 [`ZenmoFeiShi/Qx/pdddk.js`](https://github.com/ZenmoFeiShi/Qx/blob/main/pdddk.js)（上游 `1.0.0`）制作 Loon 插件。自动捕获/刷新 CK、查询打卡状态、执行每日打卡、复查积分与通知内容均保留上游业务逻辑，仅适配 Loon 运行层并保留 Quantumult X 兼容。

## 文件

| 文件 | 说明 |
| :--- | :--- |
| [`loon/PDD.plugin`](../../../loon/PDD.plugin) | Loon 插件配置 |
| [`pdddk.js`](./pdddk.js) | 适配后的业务脚本 |
| [`icons/pdd.jpg`](../../../icons/pdd.jpg) | 拼多多 App Store 官方图标（512×512） |

## 使用

1. 在 Loon 中导入插件：
   `https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/PDD.plugin`
2. 打开拼多多 App，进入 **百亿补贴会员页（打卡页）** 一次，触发 `m.pinduoduo.net` / `mobile.yangkeduo.com` 请求并自动捕获登录凭证。
3. 插件每天 **08:18** 自动查询并打卡；成功后等待 1 秒复查积分变化和连续打卡天数。
4. 若通知提示 CK 不完整或已失效，重新打开百亿补贴会员打卡页一次即可刷新。

> 当前脚本只执行每日打卡；遇到打卡抽奖日会跳过，不会自动抽奖。
> 上游将活动页 Cookie 与 `api.pinduoduo.com` Cookie 分桶保存，打卡请求使用活动页 Cookie 与 `accesstoken`；仅命中 API 域名时可能提示 CK 不完整，请按步骤进入百亿补贴会员页。

## 捕获内容与行为

- 从请求头按大小写不敏感方式读取 `cookie`、`accesstoken`、`anti-token`、`user-agent` 与 `referer`。
- 合并 Cookie，并提取 `PDDAccessToken`、`pdd_user_id`、`pdd_user_uin`、`anti-token`、页面 Referer 与真实 UA。
- 首次捕获或 token 变化时通知；普通请求仅增量合并，不重复弹窗。
- 打卡状态：
  - `can` → 执行 `manual_sign`，随后复查积分与连续打卡天数。
  - `signed` → 通知今日已打卡。
  - `draw` → 通知打卡抽奖日，已跳过，不自动抽奖。
  - 鉴权失败或风控 → 通知对应错误原因，不盲目重试。

## 与上游的适配差异

- 网络请求：`$task.fetch` → Loon `$httpClient.post` `Promise` 包装，同时保留 QX `$task.fetch` 兜底。
- 存储：`$prefs` → Loon `$persistentStore`，保留上游存储键 `PDD_STATE_KEY` 及状态结构。
- 通知：`$notify` → Loon `$notification.post`，保留 QX 兜底与原通知文案。
- 回环保护：忽略脚本自身发往 `/proxy/api/api` 的请求，避免 Loon 对脚本请求再次触发捕获。
- 设备绑定：移除上游 snippet 中绑定作者个人设备的 `require-devices`。
- 插件层：补齐 Loon 元数据、1 条聚合请求捕获规则（覆盖上游 3 个域名）与每日 `18 8 * * *` 定时任务；打卡超时设为 90 秒。
- 业务接口、请求载荷、状态判断、风控/鉴权错误码与通知内容未改动。

## 来源与验证

- 原作者：TG@ZenMoFiShi
- 上游脚本：https://github.com/ZenmoFeiShi/Qx/blob/main/pdddk.js
- 上游重写片段：https://github.com/ZenmoFeiShi/Qx/blob/main/docs/qx/pdddk.snippet
- 静态验证：`node --check`、Loon 运行层 mock 回放、插件规则校验与仓库 `node tools/verify.mjs`。
- 真机验证：需在 Loon 中启用 MITM 并进入拼多多百亿补贴会员打卡页完成抓取后验证。
